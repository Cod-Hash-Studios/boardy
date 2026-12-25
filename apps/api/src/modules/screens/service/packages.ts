import type { DesignPreviewDTO } from "@app/types/modules/design/dto";
import type {
  PackageEntryDTO,
  PackageFileDTO,
  PackageFilesDTO,
  PackageIndexDTO,
  ScreenPackagesDTO,
} from "@app/types/modules/screens/dto";
import { PACKAGE_LIMITS } from "@app/types/modules/screens/limits";
import { rateLimited } from "../../../common/errors";
import { sealed } from "../../../common/seal";
import type { Grant } from "../../../db/tenant";
import { accessOf } from "../../access";
import { type Caller, reachOf } from "../../auth";
import { requireBoard } from "../../boards";
import { consumeThrottle } from "../../rate-limit";
import { boardFileUrl } from "../addresses";
import { fontFile } from "../font-mirror";
import { knownLoads, SERVED_TAG } from "../html";
import { readParts } from "../parts";
import { packagedDocument, packagedSheet, servedPage } from "../placeholders";
import {
  assetsOfProject,
  findVariables,
  loadsOfParts,
  loadsOfScreens,
  partsOfBoard,
  screensById,
} from "../queries";
import { SHELL_PATH } from "../shell";
import { base64Of, readFile, readHtml, tokenOf } from "./common";

/**
 * A screen's page kept on the machine (decision 0031): its
 * document, the index of the files its project's screens may name, and those files' bytes, read by
 * the board alone. A document is built once per key and kept in the process, a key's content never
 * changing; a file's write rebuilds nothing, it moves the index's seal.
 */

/** What every document carries but the screen's own content: the board's additions and this format. */
const PACKAGE_FORMAT = "1";
export const PACKAGE_TAG = `${SERVED_TAG}.${PACKAGE_FORMAT}`;

/** What a request of the board spent and read, said as its answer's `Server-Timing`. */
export interface PackageTiming {
  set(name: "build" | "store" | "cached" | "reads", value: number): void;
}

/** The reads of packages and files an organization's board makes in a minute: a page of a thousand screens read ahead, many times over. */
const PACKAGE_READS = { policy: "screen-packages", limit: 3000, windowSeconds: 60 };

async function spend(caller: Caller): Promise<void> {
  const budget = await consumeThrottle(
    `screen-packages:${caller.grant.organizationId}`,
    PACKAGE_READS,
  );
  if (!budget.allowed) throw rateLimited("Too many reads of screens' pages", budget.throttled);
}

/** A board and the project whose files its screens name. */
interface BoardAt {
  id: string;
  projectId: string;
}

interface Built {
  document: Uint8Array;
  names: string[];
}

/** The documents built, by key, the least recently used giving way past `KEPT_BYTES`. */
const KEPT_BYTES = 64 * 1024 * 1024;
const kept = new Map<string, Built>();
let keptBytes = 0;

function keep(key: string, built: Built): void {
  // Built twice at once, it is kept once: its weight counted twice would never leave the count.
  keptBytes -= kept.get(key)?.document.byteLength ?? 0;
  kept.delete(key);
  kept.set(key, built);
  keptBytes += built.document.byteLength;
  for (const [old, one] of kept) {
    if (keptBytes <= KEPT_BYTES) break;
    kept.delete(old);
    keptBytes -= one.document.byteLength;
  }
}

function keptAt(key: string): Built | undefined {
  const built = kept.get(key);
  if (built) {
    // Used again: last to give way.
    kept.delete(key);
    kept.set(key, built);
  }
  return built;
}

/** Builds at once in this process: four, of which a read ahead's two at most. */
const MOST_BUILDS = 4;
const MOST_AHEAD = 2;
let building = 0;
const waiting: { ahead: boolean; go: () => void }[] = [];

function admitted(ahead: boolean): boolean {
  return building < (ahead ? MOST_AHEAD : MOST_BUILDS);
}

async function slot(ahead: boolean): Promise<() => void> {
  // A read ahead queues behind any other; the view's, admitted, passes those waiting.
  if (!admitted(ahead) || (ahead && waiting.length > 0)) {
    await new Promise<void>((go) => waiting.push({ ahead, go }));
  } else building++;
  return () => {
    building--;
    // The screen looked at first: a waiting view's request passes every read ahead.
    const next =
      waiting.findIndex((one) => !one.ahead && admitted(false)) >= 0
        ? waiting.findIndex((one) => !one.ahead)
        : waiting.findIndex((one) => admitted(one.ahead));
    if (next < 0) return;
    const [one] = waiting.splice(next, 1);
    building++;
    one?.go();
  };
}

/** The tests' door to the process's cache: emptied, a document is built again. */
export function forgetBuiltPackages(): void {
  kept.clear();
  keptBytes = 0;
}

/**
 * The documents of the board's screens asked, each at its key, built once per key. Past `pageBytes`
 * in all, the rest are neither answered nor `absent`, and asked again: 32 pages of 8 MB, in base64,
 * are more than the process holds.
 */
export async function screenPackages(
  caller: Caller,
  boardId: string,
  screenIds: readonly string[],
  ahead: boolean,
  timing: PackageTiming,
): Promise<ScreenPackagesDTO> {
  const { grant } = caller;
  await requireBoard(caller, boardId, "view");
  await spend(caller);
  const rows = (await screensById(grant, screenIds)).filter((row) => row.boardId === boardId);
  const found = new Set(rows.map((row) => row.id));
  let weight = 0;
  let cached = 0;
  let reads = 0;
  let spent = 0;
  const packages = await Promise.all(
    rows.map(async (row) => {
      const key = `${row.id}@${row.contentRevision}.${PACKAGE_TAG}`;
      let built = weight < PACKAGE_LIMITS.pageBytes ? keptAt(key) : undefined;
      if (built) cached++;
      else {
        const release = await slot(ahead);
        const started = performance.now();
        try {
          if (weight >= PACKAGE_LIMITS.pageBytes) return [];
          built = keptAt(key);
          if (!built) {
            const made = await build(grant, boardId, row);
            reads += 1 + made.parts;
            built = { document: made.document, names: made.names };
            keep(key, built);
          } else cached++;
        } finally {
          spent += performance.now() - started;
          release();
        }
      }
      weight += built.document.byteLength;
      return [
        {
          screenId: row.id,
          key,
          version: row.contentRevision,
          document: base64Of(built.document),
          names: built.names,
        },
      ];
    }),
  );
  timing.set("build", spent);
  timing.set("cached", cached);
  timing.set("reads", reads);
  return { packages: packages.flat(), absent: screenIds.filter((id) => !found.has(id)) };
}

async function build(
  grant: Grant,
  boardId: string,
  row: { fileKey: Parameters<typeof readFile>[2]; fileSha256: string },
): Promise<Built & { parts: number }> {
  const html = await readHtml(grant, row.fileKey);
  const parts = await readParts(
    html,
    (paths) => partsOfBoard(grant, boardId, paths),
    (part) => readHtml(grant, part.fileKey),
  );
  const { html: document, names } = packagedDocument(servedPage(html, parts, row.fileSha256));
  return { document: new TextEncoder().encode(document), names, parts: parts.size };
}

/** A page of texts of the caller's own, as the shell takes one: its files are read from `base`. */
export function laidPage(
  grant: Grant,
  board: BoardAt,
  { html, parts, sha256 }: { html: string; parts: ReadonlyMap<string, string>; sha256: string },
): Omit<DesignPreviewDTO, "w" | "h"> {
  const { html: document, names } = packagedDocument(servedPage(html, parts, sha256));
  const base = boardFileUrl(tokenOf(grant, board), "");
  return {
    document,
    shell: new URL(SHELL_PATH, base).href,
    base,
    sheet: names.includes("variables.css"),
  };
}

const EMPTY_SHA256 = new Bun.CryptoHasher("sha256").update("").digest("hex");

/**
 * The assets a board's own screens, parts and sheet name, which is all a person of that board alone
 * is told of: the others say what the project's other boards hold. One a file names in a way no
 * reading finds is left out, and read from its address as any the index does not know.
 */
async function assetsNamedOn(
  grant: Grant,
  boardId: string,
  sheet: Awaited<ReturnType<typeof findVariables>>,
): Promise<string[]> {
  const [shown, parts] = await Promise.all([
    loadsOfScreens(grant, [boardId]),
    loadsOfParts(grant, [boardId]),
  ]);
  const files = [...shown, ...parts, ...(sheet ? [sheet] : [])];
  const paths = new Set(files.flatMap((file) => knownLoads(file) ?? []));
  return [...paths].flatMap((path) => (path.startsWith("assets/") ? [path.slice(7)] : []));
}

/**
 * The files the caller's screens on a board may name, by path, from the database alone: the
 * project's, or those the board names for who reaches the board alone (a guest's share of it).
 */
async function indexOf(caller: Caller, board: BoardAt): Promise<PackageEntryDTO[]> {
  const { grant } = caller;
  const [sheet, project] = await Promise.all([
    findVariables(grant, board.projectId),
    accessOf(grant, reachOf(caller), { kind: "project", id: board.projectId }),
  ]);
  const names = project === null ? await assetsNamedOn(grant, board.id, sheet) : undefined;
  const assets = await assetsOfProject(grant, board.projectId, names);
  return [
    // A project with no sheet serves an empty one.
    {
      path: "variables.css",
      sha256: sheet?.fileSha256 ?? EMPTY_SHA256,
      mediaType: "text/css",
      size: sheet?.sizeBytes ?? 0,
    },
    ...assets.map((asset) => ({
      path: `assets/${asset.name}`,
      sha256: asset.fileSha256,
      mediaType: asset.mediaType,
      size: asset.sizeBytes,
    })),
  ];
}

function sealedIndex(files: PackageEntryDTO[]): PackageIndexDTO {
  return sealed({ tag: PACKAGE_TAG, shell: SHELL_PATH, files });
}

/** The board's files index, sealed (`common/seal.ts`): a read that finds it unchanged answers 304. */
export async function packageIndex(caller: Caller, boardId: string): Promise<PackageIndexDTO> {
  const { board } = await requireBoard(caller, boardId, "view");
  return sealedIndex(await indexOf(caller, board));
}

/** The seal of the caller's files index, which the board's read carries as `filesSeal`. */
export async function filesSealOf(caller: Caller, board: BoardAt): Promise<string> {
  return sealedIndex(await indexOf(caller, board)).seal;
}

const SHA256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

/**
 * The bytes of files a screen of the board may name, by path: its project's variables sheet and
 * assets, the fonts its origin serves. A sheet comes with its own files as placeholders. What a page
 * reads from its address is `absent`: a path no screen may name, a video, a file past the bound.
 * An answer weighs `aheadBytes` at most, `viewBytes` for the screen looked at: what it leaves out is
 * asked again.
 */
export async function packageFiles(
  caller: Caller,
  boardId: string,
  paths: readonly string[],
  ahead: boolean,
  timing: PackageTiming,
): Promise<PackageFilesDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  await spend(caller);
  const names = paths.filter((path) => path.startsWith("assets/")).map((path) => path.slice(7));
  const [sheet, assets] = await Promise.all([
    paths.includes("variables.css") ? findVariables(grant, board.projectId) : null,
    assetsOfProject(grant, board.projectId, names),
  ]);
  const byName = new Map(assets.map((asset) => [asset.name, asset]));
  const most = ahead ? PACKAGE_LIMITS.aheadBytes : PACKAGE_LIMITS.viewBytes;
  const files: PackageFileDTO[] = [];
  const absent: string[] = [];
  let weight = 0;
  let reads = 0;
  const started = performance.now();
  const add = (path: string, sha256: string, mediaType: string, bytes: Uint8Array) => {
    const css = mediaType.startsWith("text/css")
      ? packagedSheet(new TextDecoder().decode(bytes), path)
      : null;
    const data = css ? new TextEncoder().encode(css.css) : bytes;
    weight += data.byteLength;
    files.push({ path, sha256, mediaType, data: base64Of(data), names: css?.names ?? [] });
  };
  for (const path of paths) {
    // The first file always comes, whatever it weighs under the bound kept; the rest while they fit.
    if (files.length > 0 && weight >= most) break;
    if (path === "variables.css") {
      const bytes = sheet
        ? await readFile(grant, "screens.variables", sheet.fileKey)
        : new Uint8Array();
      if (sheet) reads++;
      add(path, sheet?.fileSha256 ?? EMPTY_SHA256, "text/css", bytes);
    } else if (path.startsWith("assets/")) {
      const asset = byName.get(path.slice(7));
      if (
        !asset ||
        asset.mediaType.startsWith("video/") ||
        asset.sizeBytes > PACKAGE_LIMITS.fileBytes
      ) {
        absent.push(path);
        continue;
      }
      reads++;
      add(
        path,
        asset.fileSha256,
        asset.mediaType,
        await readFile(grant, "screens.asset", asset.fileKey),
      );
    } else if (path.startsWith("fonts/")) {
      const font = await fontFile(path.slice(6));
      if (!font || font.bytes.byteLength > PACKAGE_LIMITS.fileBytes) absent.push(path);
      else add(path, SHA256(font.bytes), font.mediaType, font.bytes);
    } else absent.push(path);
  }
  timing.set("store", performance.now() - started);
  timing.set("reads", reads);
  return { files, absent };
}
