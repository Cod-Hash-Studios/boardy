import type { UploadBatchDTO } from "@app/types/modules/screens/dto";
import {
  assetNameSchema,
  drawingsNameSchema,
  partNameSchema,
  putPartSchema,
  putScreenSchema,
  putVariablesSchema,
  type SentPlace,
  screenPathSchema,
  sentPlaceSchema,
} from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { clipped } from "../../../common/clipped";
import { AppError } from "../../../common/errors";
import type { Grant } from "../../../db/tenant";
import type { Caller } from "../../auth";
import { livePagesOf, requireBoard, shownNodesOf } from "../../boards";
import { StorageFailed, StorageRefused, storage } from "../../storage";
import { batchToken, readBatchToken, uploadUrl } from "../addresses";
import { sameVersions } from "../ids";
import {
  assetOfAddress,
  findScreenAt,
  findVariables,
  partsOfBoard,
  type Writing,
} from "../queries";
import { sniffType, sniffVideo } from "../sniff";
import { spendPaced, spendUpload } from "./budget";
import {
  assertRoomFor,
  FileTaken,
  oneCalled,
  requireProjectWriter,
  requireScreenWriter,
} from "./common";
import { putDrawings } from "./drawn";
import { nameAsset, putVariables, typeOfName } from "./files";
import { putPart } from "./parts";
import { putScreen } from "./screens";
import { sender } from "./sender";
import { TOO_SLOW } from "./uploads";

/**
 * One address for a batch of a board's files (`docs/features/agents/agent-links.md`, "Sending
 * files"): `curl` puts each file's path after it, so an agent writes one short command whatever
 * their number, and says neither type nor size. The address names a link and a board; the link is
 * read again at each file. No row is kept of it: what it may send is bounded by the link.
 */

const ADDRESS_SECONDS = secondsOf(30 * MINUTE);

/**
 * The command that sends a folder from inside it: `s` reads paths, one a line, a new screen's place
 * after its own. The sheet, the parts and the assets go first, so each screen is drawn once, with
 * what it loads; the drawings go last, their arrows aiming at screens. It prints what was refused or
 * wants a look, then how many arrived: a thousand
 * lines of success would cost the agent's conversation what the address spares it.
 */
const folderCommand = (url: string) =>
  `s() { awk '{f=$0; sub(/\\?.*/,"",f); gsub(/ /,"%20"); print "url=\\"${url}" $0 "\\"\\nupload-file=\\"" f "\\""}' | curl -g --no-progress-meter -Z --parallel-max 6 --retry 3 -K - | awk '/: (added|unchanged)/{n++} !/: (added|unchanged)[^;]*$/{print} END{print n+0 " arrived"}'; }
find variables.css parts assets -type f ! -name '.*' 2>/dev/null | s
ls | grep '\\.html$' | s
[ ! -d drawings ] || find drawings -type f -name '*.json' | s`;

/** The address, for the link asking. */
export async function uploadBatch(
  caller: Caller,
  boardId: string,
  overwrite: boolean,
): Promise<UploadBatchDTO> {
  const { linkId } = await requireScreenWriter(caller, boardId);
  if (!linkId) throw new Error("A screen's writer is an agent link");
  const token = batchToken(
    { organizationId: caller.grant.organizationId, linkId, boardId, overwrite },
    ADDRESS_SECONDS,
  );
  const url = `${uploadUrl(token)}/`;
  return {
    url,
    expiresAt: new Date(Date.now() + ADDRESS_SECONDS * SECOND).toISOString(),
    command: `curl --fail-with-body -T "{logo.png,hero.mp4}" ${url}`,
    folder: folderCommand(url),
  };
}

/** What a terminal reads for each file it sent: one line. */
interface Line {
  status: number;
  line: string;
}

type Sent = { path: string; most: number } & (
  | { kind: "screen" | "sheet" | "drawings" }
  | { kind: "part"; name: string }
  | { kind: "asset"; name: string; mediaType: string }
);

/** The file of a board a path after the address names; `null` for none. */
function sentAs(given: string): Sent | null {
  if (given === "variables.css")
    return { kind: "sheet", path: given, most: SCREEN_LIMITS.variablesBytes };
  if (screenPathSchema.safeParse(given).success)
    return { kind: "screen", path: given, most: SCREEN_LIMITS.htmlBytes };
  if (given.startsWith("parts/")) {
    const name = given.slice("parts/".length);
    return partNameSchema.safeParse(name).success
      ? { kind: "part", name, path: given, most: SCREEN_LIMITS.partBytes }
      : null;
  }
  if (given.startsWith("drawings/"))
    return drawingsNameSchema.safeParse(given.slice("drawings/".length)).success
      ? { kind: "drawings", path: given, most: SCREEN_LIMITS.drawingsBytes }
      : null;
  const name = given.startsWith("assets/") ? given.slice("assets/".length) : given;
  const mediaType = typeOfName(name);
  if (!mediaType || !assetNameSchema.safeParse(name).success) return null;
  const video = mediaType.startsWith("video/");
  const most = video ? SCREEN_LIMITS.videoBytes : SCREEN_LIMITS.fileBytes;
  return { kind: "asset", name, mediaType, path: `assets/${name}`, most };
}

/** What stands at the path already: the SHA-256s that name its version and its size, or nothing. */
async function heldAt(
  grant: Grant,
  board: { id: string; projectId: string },
  file: Sent,
): Promise<{ sha256s: string[]; bytes: number } | null> {
  if (file.kind === "asset") {
    const held = await assetOfAddress(grant.organizationId, board.projectId, file.name);
    return held ? { sha256s: [], bytes: held.sizeBytes } : null;
  }
  // Its drawings' own ids say whether it was sent (`./drawn.ts`).
  if (file.kind === "drawings") return null;
  if (file.kind === "screen") {
    const screen = await findScreenAt(grant, board.id, file.path);
    return (
      screen && {
        sha256s: [screen.fileSha256, ...sameVersions(screen)],
        bytes: screen.sizeBytes,
      }
    );
  }
  const held =
    file.kind === "sheet"
      ? await findVariables(grant, board.projectId)
      : (await partsOfBoard(grant, board.id, [file.path]))[0];
  return held ? { sha256s: [held.fileSha256], bytes: held.sizeBytes } : null;
}

/** A text file's bytes, bounded already, of the length announced; `null` for another length. */
async function wholeOf(body: ReadableStream<Uint8Array>, bytes: number) {
  const whole = new Uint8Array(bytes);
  let at = 0;
  for await (const chunk of body) {
    if (at + chunk.byteLength > bytes) return null;
    whole.set(chunk, at);
    at += chunk.byteLength;
  }
  return at === bytes ? whole : null;
}

/** The page and the section a place names, as ids. */
async function holderOf(grant: Grant, boardId: string, { page, section }: SentPlace) {
  if (page === undefined && section === undefined) return {};
  const pages = await livePagesOf(grant, [boardId]);
  const on = page === undefined ? pages : [oneCalled("page", page, pages)];
  if (section === undefined) return { pageId: on[0]?.id };
  const nodes = await shownNodesOf(
    grant,
    on.map((one) => one.id),
  );
  const holder = oneCalled(
    "section",
    section,
    nodes.filter((node) => node.kind !== "object"),
  );
  return { pageId: holder.pageId, parentId: holder.id };
}

/** A text file written as its own route writes it, and what its line says of it. */
async function writeText(
  caller: Caller,
  board: { id: string; projectId: string },
  file: Extract<Sent, { kind: "screen" | "part" | "sheet" | "drawings" }>,
  { text, bytes }: { text: string; bytes: number },
  place: SentPlace,
  existed: boolean,
  over: Writing["over"],
): Promise<string> {
  if (file.kind === "drawings")
    return putDrawings(caller, board.id, { path: file.path, text, bytes });
  if (file.kind === "sheet") {
    await putVariables(caller, board.projectId, putVariablesSchema.parse({ css: text }), over);
    return "added";
  }
  if (file.kind === "part") {
    await putPart(caller, board.id, file.name, putPartSchema.parse({ html: text }), over);
    return "added";
  }
  const { page: _page, section: _section, ...box } = place;
  const holder = await holderOf(caller.grant, board.id, place);
  const screen = await putScreen(
    caller,
    board.id,
    file.path,
    putScreenSchema.parse({ html: text, ...box, ...holder }),
    { over },
  );
  const at = [screen.w, screen.h, screen.x, screen.y].map(Math.round);
  return [
    `added, ${at[0]}×${at[1]} at ${at[2]},${at[3]}`,
    ...(existed && Object.keys(place).length > 0
      ? ["it existed: its place is kept, move it with arrange"]
      : []),
    ...(screen.missingParts.length
      ? [`missing parts: ${screen.missingParts.map((path) => clipped(path, 120)).join(", ")}`]
      : []),
    ...(screen.warnings.length ? [`warnings: ${screen.warnings.join(" ")}`] : []),
  ].join("; ");
}

/**
 * A file of a batch, under the path after its address. Everything the request says is judged before
 * a byte is read: the signature, the path, which names a screen, a part, the sheet or an asset and
 * nothing else, its place, the length, the link, the file it would write over, the link's bounds.
 * Then its bytes: an asset's of the type its name says, any other's a text.
 */
export async function receiveInBatch(
  token: string,
  given: string,
  request: {
    place: Record<string, string>;
    contentLength: string | null;
    body: ReadableStream<Uint8Array> | null;
  },
): Promise<Line> {
  const address = readBatchToken(token);
  if (!address)
    return { status: 404, line: "This upload address is unknown or expired: call upload again" };
  const file = sentAs(given);
  if (!file)
    return {
      status: 400,
      line: 'Refused: a file is a screen "home.html", a part "parts/nav.html", "variables.css", a file of drawings "drawings/map.json", or an asset: lowercase letters, digits, "-" and "_", then png, jpg, webp, gif, svg, woff2, mp4, webm or mov. Rename it, or put the name you want after the address',
    };
  const { organizationId, linkId, boardId, overwrite } = address;
  const refused = (status: number, why: string): Line => ({
    status,
    line: `${file.path}: refused, ${why}`,
  });
  const place = sentPlaceSchema.safeParse(request.place);
  if (!place.success)
    return refused(
      400,
      `its place takes title, page, section, x, y, w and h: ${place.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`.trim()).join(", ")}`,
    );
  if (file.kind !== "screen" && Object.keys(place.data).length > 0)
    return refused(400, "only a screen has a place");
  if (!request.contentLength || !/^\d{1,15}$/.test(request.contentLength))
    return refused(411, "its length is not said: send a file, not a pipe");
  const bytes = Number(request.contentLength);
  if (bytes > file.most) return refused(413, `it is past ${file.most / 1_000_000} MB`);
  if (bytes === 0 || !request.body) return refused(400, "it is empty");

  const closed = () => refused(403, "this agent link no longer opens this board");
  // An asset and the sheet are the project's: a link of one board writes none.
  const reach = async (caller: Caller) => {
    const { board } = await requireBoard(caller, boardId, "edit");
    if (file.kind === "asset" || file.kind === "sheet")
      await requireProjectWriter(caller, board.projectId);
    return board;
  };
  const opened = await sender(organizationId, linkId, reach);
  if (!opened) return closed();
  const { grant } = opened.caller;
  const taken = () =>
    refused(
      409,
      `the ${file.kind === "screen" || file.kind === "part" ? "board" : "project"} has it already: call upload with \`overwrite\` to write over it`,
    );
  const held = await heldAt(grant, opened.reached, file);
  if (held && !overwrite && file.kind === "asset") return taken();

  try {
    await spendPaced(linkId, organizationId);
    // A text's bytes are counted by its own write, which every way of writing one goes through.
    if (file.kind !== "asset") {
      const whole = await wholeOf(request.body, bytes);
      if (!whole) return refused(413, `it is not the ${bytes} bytes announced`);
      const sha256 = new Bun.CryptoHasher("sha256").update(whole).digest("hex");
      if (held?.sha256s.includes(sha256)) return { status: 200, line: `${file.path}: unchanged` };
      if (held && !overwrite) return taken();
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(whole);
      } catch {
        return refused(415, "it is no UTF-8 text");
      }
      // Judged again, as an asset is below: its bytes may have taken minutes.
      const still = await sender(organizationId, linkId, reach);
      if (!still) return closed();
      const said = await writeText(
        still.caller,
        still.reached,
        file,
        { text, bytes },
        place.data,
        held !== null,
        // Judged again as it is written: another may have made the file since it was looked for.
        overwrite ? "any" : "none",
      );
      const status = said.startsWith("unchanged") ? 200 : 201;
      return { status, line: `${file.path}: ${said}` };
    }
    await assertRoomFor(grant, bytes - (held?.bytes ?? 0));
    await spendUpload(linkId, bytes);
    const stored = await storage.receive(
      grant,
      "screens.asset",
      storage.newKey(grant, "screens.asset"),
      request.body,
      { bytes, mediaType: file.mediaType },
      file.mediaType.startsWith("video/") ? sniffVideo : sniffType,
    );
    // A slow link sends for minutes: judged again, so one withdrawn meanwhile names nothing.
    const still = await sender(organizationId, linkId, reach);
    if (!still) return closed();
    const added = await nameAsset(
      still.caller.grant,
      still.caller.actor,
      still.reached.projectId,
      file.name,
      stored,
      overwrite,
    );
    if (!added) return taken();
    return { status: 201, line: `${added.path}: added, ${added.size} bytes` };
  } catch (error) {
    if (error instanceof FileTaken) return taken();
    if (error instanceof StorageRefused && error.refusal === "upload_unknown")
      return refused(408, TOO_SLOW);
    if (error instanceof StorageRefused)
      return error.refusal === "type_refused"
        ? refused(415, file.kind === "asset" ? `its bytes are no ${file.mediaType}` : "its type")
        : refused(413, `it is not the ${bytes} bytes announced`);
    if (error instanceof StorageFailed) return refused(503, "the file store is unavailable");
    if (error instanceof AppError) return refused(error.statusCode, error.message);
    throw error;
  }
}
