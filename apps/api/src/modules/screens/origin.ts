import { isUuid } from "@app/types";
import { type MixRecipe, mixRecipeSchema } from "@app/types/modules/proposals/inputs";
import { SCREEN_PATH_PATTERN } from "@app/types/modules/screens/inputs";
import { MINUTE, secondsOf } from "@app/utils/time";
import { env } from "../../config/env";
import { type PublishedFiles, publishedFiles } from "../boards";
import { libraryPicture } from "../library";
import { consumeThrottle } from "../rate-limit";
import { type ObjectKey, type StoragePurpose, storage } from "../storage";
import {
  type BoardAddress,
  readBoardToken,
  readClientToken,
  readExportToken,
  readPublicationToken,
  readVersionToken,
  type VersionAddress,
} from "./addresses";
import { fontFile } from "./font-mirror";
import { galleryPage, galleryPart } from "./gallery";
import { SERVED_TAG } from "./html";
import { versionsOf } from "./ids";
import { clipOwed } from "./mappers";
import { readParts } from "./parts";
import { servedPage } from "./placeholders";
import { type ClientPage, proposalsHook } from "./proposals";
import {
  assetOfAddress,
  boardFileOfAddress,
  exportOfAddress,
  grantOfAddress,
  partsOfAddress,
  previewOfAddress,
  screenImageOfAddress,
  screenOfAddress,
  sectionImageOfAddress,
  sheetOfAddress,
  tileOfAddress,
  variablesOfAddress,
} from "./queries";
import { SHELL_HTML, SHELL_TAG } from "./shell";
import { sniffType } from "./sniff";
import { type VersionFiles, versionFilesHook } from "./version-files";

/**
 * The screens' own origin (`SCREENS_ORIGIN`): a board's screens, parts, assets, fonts, variables
 * sheet, images and an export's file, each at a signed, short-lived address. A screen is untrusted
 * code: it is served sandboxed, may load from this origin alone, and no answer
 * here sets or reads a cookie, so nothing of the app's session is in reach of a screen's script.
 *
 * `serveScreensFile()` is the one resolver: the origin's listener answers with it, and the headless
 * renderer answers every request of a page it draws with it, so both load the same files.
 */

export interface Served {
  status: number;
  body: Uint8Array;
  headers: Record<string, string>;
}

/**
 * What a screen may load and do: its own files and those of any site over `https`, as a page of the
 * web does (a library from a CDN, an image by its address, a request its script sends), so HTML
 * written elsewhere runs as written. What holds it is the sandbox, not the list: an origin of its
 * own with no session, no cookie and no storage, no frame inside it, no form sent, no top
 * navigation. A screen's script reads its own board's files and nothing else of anyone's.
 * Run for real (`run`), it may take the pointer too, as a game or a 3D scene does (decision 0032).
 */
export function screenPolicy(run = false): string {
  return [
    run ? "sandbox allow-scripts allow-pointer-lock" : "sandbox allow-scripts",
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",
    "style-src 'self' 'unsafe-inline' https:",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https:",
    "media-src 'self' data: blob: https:",
    // What it made itself too: a GLB's textures are read back from its own bytes.
    "connect-src 'self' data: blob: https:",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${env.appOrigins.join(" ")}`,
  ].join("; ");
}

export const COMMON = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // An address lives an hour at most, and holds one version of its file.
  "Cache-Control": "private, max-age=3600",
  // The app's pages show its images; a sandboxed screen's opaque origin fetches its fonts in CORS mode.
  "Cross-Origin-Resource-Policy": "cross-origin",
  "Access-Control-Allow-Origin": "*",
};

/** An address that names one content for ever, for anyone. */
const FOR_GOOD = "public, max-age=31536000, immutable";

function ok(body: Uint8Array, mediaType: string, extra: Record<string, string> = {}): Served {
  return { status: 200, body, headers: { ...COMMON, "Content-Type": mediaType, ...extra } };
}

/**
 * A file a write changes in place (a screen, a part, the variables sheet, an asset): asked again on
 * each load and answered 304 while unchanged, so a rewrite shows at once, never an hour later.
 */
function fresh(body: Uint8Array, mediaType: string, extra: Record<string, string> = {}): Served {
  const tag = new Bun.CryptoHasher("sha256").update(body).digest("hex");
  return ok(body, mediaType, { "Cache-Control": "no-cache", ETag: `"${tag}"`, ...extra });
}

const sandboxed = (body: Uint8Array, mediaType: string, run = false) =>
  fresh(body, mediaType, { "Content-Security-Policy": screenPolicy(run) });

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function read(grantOf: BoardAddress, purpose: StoragePurpose, key: ObjectKey) {
  return storage.read(grantOfAddress(grantOf.organizationId), purpose, key);
}

/** What an address says beside its path. */
interface Asked {
  /** `?v=`: the version of the file it stands at. */
  version: string | null;
  /** `?run=1`: a screen run for real (PRO-07). */
  run: boolean;
  /** `?play=1`: a screen in the prototype's player, with what an app does by itself (PRO-17). */
  play: boolean;
  /** `?when=`: the state it is laid in (PRO-23). */
  when: string | null;
  /** `?p=`: the screen as a proposal of its board shows it (`docs/decisions/0035`). */
  proposal: string | null;
  /** `?mood=`, `?layout=`, `?content=`, `?block=`: the same of several of them mixed (PRP-18). */
  mix: MixRecipe | null;
}

/**
 * A screen, its parts in their place, and the prototype's links handed to the player.
 * Asked at the address of the version it stands at (`?v=`, the one a board lays its live page
 * from), it is kept by the browser as long as the address lives: a write of it or of a part gives
 * it another address, so a board that lays the same screen again asks nothing. Asked at any other,
 * it is asked again on each load.
 */
async function screenFile(
  address: BoardAddress,
  path: string,
  { version, run, play, when, proposal, mix }: Asked,
): Promise<Served | null> {
  const row = await screenOfAddress(address.organizationId, address.boardId, path);
  if (!row) return null;
  const file = text(await read(address, "screens.file", row.fileKey));
  const grant = grantOfAddress(address.organizationId);
  const at = {
    boardId: address.boardId,
    screenId: row.id,
    html: file,
    versions: versionsOf(row),
  };
  const proposed = proposal
    ? await proposalsHook.get().page(grant, { ...at, proposalId: proposal })
    : mix !== null && (await proposalsHook.get().mix(grant, { ...at, recipe: mix }));
  if (proposed === null) return null;
  const html = proposed === false ? file : proposed;
  const parts = await partsShown(address, html);
  // A proposal's page bears a SHA-256 of its own: a change made by hand on it names no screen's file.
  const sha256 =
    proposed === false
      ? row.fileSha256
      : new Bun.CryptoHasher("sha256").update(proposed).digest("hex");
  const served = new TextEncoder().encode(servedPage(html, parts, sha256, { when, play }));
  // The player's layer is not in the version's tag: asked again, never kept from the release before.
  return !play && proposed === false && version === `${row.contentRevision}.${SERVED_TAG}`
    ? ok(served, "text/html; charset=utf-8", { "Content-Security-Policy": screenPolicy(run) })
    : sandboxed(served, "text/html; charset=utf-8", run);
}

/** The texts of the parts a page shows. */
const partsShown = (address: BoardAddress, html: string) =>
  readParts(
    html,
    (paths) => partsOfAddress(address.organizationId, address.boardId, paths),
    async (part) => text(await read(address, "screens.file", part.fileKey)),
  );

/** The most of a video one answer carries: a browser asks the next range as it plays. */
const VIDEO_RANGE_BYTES = 4 * 1024 * 1024;

/**
 * A video by ranges alone (`Range: bytes=…`, RFC 9110 §14), which every browser's player asks for and
 * Safari needs to play at all: never read whole, an answer carries `VIDEO_RANGE_BYTES` at most, and a
 * request naming no range is answered its first. `null` for a range past its end (a 416).
 */
export function videoRange(
  range: string | null,
  size: number,
): { start: number; end: number } | null {
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range?.trim() ?? "bytes=0-");
  if (!asked || (asked[1] === "" && asked[2] === ""))
    return { start: 0, end: Math.min(size, VIDEO_RANGE_BYTES) - 1 };
  let start: number;
  let end: number;
  if (asked[1] === "") {
    start = Math.max(0, size - Number(asked[2]));
    end = size - 1;
  } else {
    start = Number(asked[1]);
    end = asked[2] === "" ? size - 1 : Math.min(Number(asked[2]), size - 1);
  }
  if (start >= size || end < start) return null;
  return { start, end: Math.min(end, start + VIDEO_RANGE_BYTES - 1) };
}

async function videoFile(
  address: BoardAddress,
  file: { fileKey: ObjectKey; mediaType: string; sizeBytes: number },
  range: string | null,
): Promise<Served> {
  const size = file.sizeBytes;
  const part = videoRange(range, size);
  if (!part)
    return {
      status: 416,
      body: new Uint8Array(),
      headers: { ...COMMON, "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" },
    };
  const body = await storage.readRange(
    grantOfAddress(address.organizationId),
    file.fileKey,
    part.start,
    part.end,
  );
  return {
    status: 206,
    body,
    headers: {
      ...COMMON,
      "Content-Type": file.mediaType,
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${part.start}-${part.end}/${size}`,
    },
  };
}

/** A board's file by its path under the board's token, and what its address says beside it. */
async function boardFile(
  address: BoardAddress,
  path: string,
  asked: Asked,
  range: string | null,
): Promise<Served | null> {
  if (SCREEN_PATH_PATTERN.test(path)) return screenFile(address, path, asked);
  const shown = galleryPart(path);
  if (shown) {
    const parts = await partsShown(address, `<boardy-part src="${shown}">`);
    if (!parts.has(shown)) return null;
    const page = new TextEncoder().encode(galleryPage(shown, parts));
    return sandboxed(page, "text/html; charset=utf-8");
  }
  const { version } = asked;
  const [head, ...rest] = path.split("/");
  const name = rest.join("/");
  switch (head) {
    case "parts": {
      const [part] = await partsOfAddress(address.organizationId, address.boardId, [path]);
      if (!part) return null;
      return sandboxed(
        await read(address, "screens.file", part.fileKey),
        "text/html; charset=utf-8",
      );
    }
    case "assets": {
      const asset = await assetOfAddress(address.organizationId, address.projectId, name);
      if (!asset) return null;
      if (asset.mediaType.startsWith("video/")) return videoFile(address, asset, range);
      const bytes = await read(address, "screens.asset", asset.fileKey);
      return asset.mediaType === "image/svg+xml"
        ? sandboxed(bytes, asset.mediaType)
        : fresh(bytes, asset.mediaType);
    }
    case "fonts": {
      const font = await fontFile(name);
      return font ? ok(font.bytes, font.mediaType) : null;
    }
    case "variables.css": {
      const sheet = await variablesOfAddress(address.organizationId, address.projectId);
      // A screen links the sheet before an agent writes it: an empty one, not a failed load.
      if (!sheet) return fresh(new Uint8Array(), "text/css; charset=utf-8");
      return fresh(
        await read(address, "screens.variables", sheet.fileKey),
        "text/css; charset=utf-8",
      );
    }
    case "files": {
      if (!isUuid(name)) return null;
      const file = await boardFileOfAddress(address.organizationId, address.boardId, name);
      if (!file) return null;
      if (file.mediaType.startsWith("video/")) return videoFile(address, file, range);
      return ok(await read(address, "screens.board-file", file.fileKey), file.mediaType);
    }
    case "images": {
      // `<size>.webp` or `<size>.png`, as the screen's images are stored (`imageFile`), and the
      // bare size, which a page of ours asks whatever they are. Each answers what is held, typed
      // by its bytes: an address made before an image was encoded again still shows it.
      const [screenId, file] = rest;
      const size = /^(small|large|thumb|sharp)(?:\.webp|\.png)?$/.exec(file ?? "")?.[1];
      if (!screenId || !isUuid(screenId) || !size) return null;
      const image = await screenImageOfAddress(address.organizationId, address.boardId, screenId);
      const key =
        size === "small"
          ? image?.imageKey
          : size === "large"
            ? image?.imageLargeKey
            : size === "sharp"
              ? image?.imageSharpKey
              : image?.imageThumbKey;
      if (!key) return null;
      const picture = await read(address, "screens.image", key);
      return ok(picture, sniffType(picture) ?? "image/png");
    }
    case "clips": {
      const screenId = name.replace(/\.webm$/, "");
      if (!isUuid(screenId)) return null;
      const shown = await screenImageOfAddress(address.organizationId, address.boardId, screenId);
      // At its own drawing's address alone: the picture it plays over may be kept from before.
      if (!shown?.clipKey || !shown.clipBytes || clipOwed(shown)) return null;
      if (version !== String(shown.clipAt?.getTime())) return null;
      const clip = { fileKey: shown.clipKey, mediaType: "video/webm", sizeBytes: shown.clipBytes };
      return videoFile(address, clip, range);
    }
    case "preview.png": {
      const preview = await previewOfAddress(address.organizationId, address.boardId);
      if (!preview) return null;
      // Drawn by the worker as a PNG, or sent by a browser as its canvas encoded it.
      const picture = await read(address, "screens.image", preview.imageKey);
      return ok(picture, sniffType(picture) ?? "image/png");
    }
    case "sheets": {
      // A tile of a page's far view (`<page>/<level>/<col>_<row>.webp`), at its own drawing's
      // address alone, as the one picture below.
      const [tilePage, level, place] = rest;
      const at = /^(-?\d+)_(-?\d+)\.webp$/.exec(place ?? "");
      if (tilePage && level && at) {
        if (!isUuid(tilePage) || !/^\d$/.test(level)) return null;
        const tile = await tileOfAddress(address.organizationId, address.boardId, {
          pageId: tilePage,
          level: Number(level),
          col: Number(at[1]),
          row: Number(at[2]),
        });
        if (!tile || version !== String(tile.drawnAt.getTime())) return null;
        const picture = await read(address, "screens.image", tile.imageKey);
        return ok(picture, sniffType(picture) ?? "image/webp");
      }
      // A page's far view, a WebP the worker drew: its type read from its bytes, as a preview's.
      const pageId = name.replace(/\.webp$/, "");
      if (!isUuid(pageId)) return null;
      const sheet = await sheetOfAddress(address.organizationId, address.boardId, pageId);
      // At the address of the drawing it names alone: a screen's place is read in that drawing,
      // and the next one, laid out anew, would be cut at the wrong places.
      if (!sheet || version !== String(sheet.drawnAt.getTime())) return null;
      const picture = await read(address, "screens.image", sheet.imageKey);
      return ok(picture, sniffType(picture) ?? "image/webp");
    }
    case "sections": {
      const nodeId = name.replace(/\.png$/, "");
      if (!isUuid(nodeId)) return null;
      const image = await sectionImageOfAddress(address.organizationId, address.boardId, nodeId);
      return image ? ok(await read(address, "screens.image", image.imageKey), "image/png") : null;
    }
    default:
      return null;
  }
}

/** The files beside it a page names (`assets/logo.png`), never the end of another site's address. */
const BESIDE = /(?<![\w./-])(?:\.\/)?((?:assets|files)\/[\w.-]+)/g;

/** The files a client's pages name, by the page and what it shows: read once, asked for by each. */
const named = new Map<string, ReadonlySet<string>>();
const NAMED_AT_MOST = 200;

async function namesOf(address: BoardAddress, page: ClientPage, asked: Asked) {
  const key = `${asked.proposal} ${page.path} ${page.version}`;
  const held = named.get(key);
  if (held) return held;
  const holders = [
    await screenFile(address, page.path, asked),
    await boardFile(address, "variables.css", asked, null),
  ];
  const names = new Set(
    holders.flatMap((holder) =>
      holder ? [...text(holder.body).matchAll(BESIDE)].flatMap(([, name]) => name ?? []) : [],
    ),
  );
  const [oldest] = named.keys();
  if (oldest !== undefined && named.size >= NAMED_AT_MOST) named.delete(oldest);
  named.set(key, names);
  return names;
}

/** What is served through one link: far past what its holders scroll through in a minute. */
export const clientFiles = (linkId: string) => ({
  key: `proposal-link-files:${linkId}`,
  rule: { policy: "proposal-link-files", limit: 2_000, windowSeconds: secondsOf(MINUTE) },
});

/**
 * A page of one proposal through a client's link, and what that page loads: its fonts, the sheet, and
 * the assets the page or the sheet names. Every other file of the board answers as none, and the link
 * is asked at each one, so what is taken back is gone at once.
 */
async function clientFile(token: string, path: string, range: string | null) {
  const signed = readClientToken(token);
  if (!signed || ![signed.linkId, signed.proposalId, signed.screenId].every(isUuid)) return null;
  const { key, rule } = clientFiles(signed.linkId);
  const budget = await consumeThrottle(key, rule);
  if (!budget.allowed)
    return {
      status: 429,
      body: new TextEncoder().encode("Too many requests"),
      headers: {
        ...COMMON,
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": String(budget.throttled.retryAfterSeconds),
      },
    };
  const page = await proposalsHook.get().clientPage(signed);
  if (!page) return null;
  const address = { ...page, expires: signed.expires };
  const asked: Asked = {
    version: null,
    run: false,
    play: false,
    when: null,
    proposal: signed.proposalId,
    mix: null,
  };
  if (path === page.path) return screenFile(address, path, asked);
  const [head] = path.split("/");
  if (head === "fonts" || path === "variables.css") return boardFile(address, path, asked, range);
  if (head !== "assets" && head !== "files") return null;
  const names = await namesOf(address, page, asked);
  return names.has(path) ? boardFile(address, path, asked, range) : null;
}

/** What each published prototype shows, read once for the many files one opening asks. */
const published = new Map<string, { until: number; files: Promise<PublishedFiles | null> }>();
const PUBLISHED_AT_MOST = 200;
/** How long one cut, or a screen moved out of it, may still be served by an address made before. */
export const PUBLISHED_MS = 10_000;

function filesPublished(organizationId: string, id: string): Promise<PublishedFiles | null> {
  const held = published.get(id);
  if (held && held.until > Date.now()) return held.files;
  const files = publishedFiles(grantOfAddress(organizationId), id);
  published.delete(id);
  const [oldest] = published.keys();
  if (oldest !== undefined && published.size >= PUBLISHED_AT_MOST) published.delete(oldest);
  published.set(id, { until: Date.now() + PUBLISHED_MS, files });
  // A read that failed is not kept: the next file asks again.
  files.catch(() => published.delete(id));
  return files;
}

/**
 * A file under a published prototype's token (BRD-71): a screen it shows, its images and its loop, and
 * what a page loads beside it. The board's other screens, its parts, its far views and its proposals
 * answer as none, whatever name is tried.
 */
async function publishedFile(
  token: string,
  path: string,
  asked: Asked,
  range: string | null,
): Promise<Served | null> {
  const signed = readPublicationToken(token);
  if (!signed || ![signed.organizationId, signed.publicationId].every(isUuid)) return null;
  if (asked.proposal !== null || asked.mix !== null) return null;
  const files = await filesPublished(signed.organizationId, signed.publicationId);
  if (!files) return null;
  const [head, name = ""] = path.split("/");
  const isShown =
    files.screens.has(path) ||
    path === "variables.css" ||
    head === "fonts" ||
    head === "assets" ||
    head === "files" ||
    ((head === "images" || head === "clips") &&
      [...files.screens.values()].includes(name.replace(/\.webm$/, "")));
  if (!isShown) return null;
  const { boardId, projectId } = files;
  const address = {
    organizationId: signed.organizationId,
    boardId,
    projectId,
    expires: signed.expires,
  };
  return boardFile(address, path, asked, range);
}

/** Each version's files, read once for the many one opening asks. */
const versions = new Map<string, { until: number; files: Promise<VersionFiles | null> }>();

function filesOfVersion({ organizationId, versionId }: VersionAddress) {
  const held = versions.get(versionId);
  if (held && held.until > Date.now()) return held.files;
  const files = versionFilesHook.get()(grantOfAddress(organizationId), versionId);
  versions.delete(versionId);
  const [oldest] = versions.keys();
  if (oldest !== undefined && versions.size >= PUBLISHED_AT_MOST) versions.delete(oldest);
  versions.set(versionId, { until: Date.now() + PUBLISHED_MS, files });
  files.catch(() => versions.delete(versionId));
  return files;
}

/**
 * A screen as a version of its board held it, its parts too, and beside it what is the project's:
 * its sheet, its assets and its fonts, which no version keeps, as they are now.
 */
async function versionFile(
  address: VersionAddress,
  path: string,
  asked: Asked,
  range: string | null,
): Promise<Served | null> {
  const files = await filesOfVersion(address);
  if (!files) return null;
  const screen = files.screens.get(path);
  if (screen) {
    const html = text(await read(address, "screens.file", screen.fileKey));
    const { parts: kept } = files;
    const parts = kept
      ? await readParts(
          html,
          async (paths) =>
            paths.flatMap((one) => {
              const part = kept.get(one);
              return part ? [{ path: one, ...part }] : [];
            }),
          async (part) => text(await read(address, "screens.file", part.fileKey)),
        )
      : await partsShown(address, html);
    const page = servedPage(html, parts, screen.sha256, { when: asked.when, play: asked.play });
    return sandboxed(new TextEncoder().encode(page), "text/html; charset=utf-8", asked.run);
  }
  const [head] = path.split("/");
  const isBeside =
    path === "variables.css" || head === "assets" || head === "fonts" || head === "files";
  return isBeside ? boardFile(address, path, asked, range) : null;
}

async function exportFile(token: string, fileName: string): Promise<Served | null> {
  const address = readExportToken(token);
  if (!address || !isUuid(address.exportId)) return null;
  const row = await exportOfAddress(address.organizationId, address.exportId);
  if (!row?.fileKey || !row.mediaType) return null;
  const bytes = await storage.read(
    grantOfAddress(address.organizationId),
    "screens.export",
    row.fileKey,
  );
  // The name as written for a browser that reads `filename*`, its plain-ASCII shape for one that does not.
  let name: string;
  try {
    name = decodeURIComponent(fileName);
  } catch {
    name = fileName;
  }
  const plain = name.normalize("NFD").replace(/[^a-z0-9 ._-]/gi, "") || "boardy";
  return ok(bytes, row.mediaType, {
    "Content-Disposition": `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  });
}

/**
 * Answers an address of the screens' origin, or `null` for none (a 404); `range`, the request's
 * `Range`, is read for a video alone.
 */
export async function serveScreensFile(
  url: string,
  range: string | null = null,
): Promise<Served | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== new URL(env.SCREENS_ORIGIN).origin) return null;
  const segments = parsed.pathname.split("/").slice(1).map(decodeURIComponent);
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".."))
    return null;
  const [kind, token, ...rest] = segments;
  if (kind === "fonts" && token) {
    const font = await fontFile([token, ...rest].join("/"));
    return font ? ok(font.bytes, font.mediaType) : null;
  }
  // The library's pictures, ours and the same for all: each address carries its picture's digest.
  if (kind === "library" && token && rest.length === 0) {
    const picture = await libraryPicture(token);
    return picture && ok(picture, "image/webp", { "Cache-Control": FOR_GOOD });
  }
  // The shell holds no data: one address per release, kept by the browser for good.
  if (kind === "shell" && token === `${SHELL_TAG}.html` && rest.length === 0)
    return ok(new TextEncoder().encode(SHELL_HTML), "text/html; charset=utf-8", {
      "Content-Security-Policy": screenPolicy(),
      "Cache-Control": FOR_GOOD,
    });
  if (!token || rest.length === 0) return null;
  if (kind === "x") return exportFile(token, rest.join("/"));
  if (kind === "c") return clientFile(token, rest.join("/"), range);
  if (kind !== "b") return null;
  const query = parsed.searchParams;
  const proposal = query.get("p");
  if (proposal !== null && !isUuid(proposal)) return null;
  const recipe = mixRecipeSchema.safeParse(Object.fromEntries(query));
  if (!recipe.success) return null;
  const mix = Object.keys(recipe.data).length > 0 ? recipe.data : null;
  const asked: Asked = {
    version: query.get("v"),
    run: query.get("run") === "1",
    play: query.get("play") === "1",
    when: query.get("when"),
    proposal,
    mix,
  };
  const path = rest.join("/");
  const then = readVersionToken(token);
  if (then) {
    if (![then.organizationId, then.boardId, then.projectId, then.versionId].every(isUuid))
      return null;
    return versionFile(then, path, asked, range);
  }
  const address = readBoardToken(token);
  if (!address) return publishedFile(token, path, asked, range);
  if (![address.organizationId, address.boardId, address.projectId].every(isUuid)) return null;
  return boardFile(address, path, asked, range);
}
