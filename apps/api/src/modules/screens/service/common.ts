import type { Access } from "@app/types/modules/access/enums";
import type { ImageDTO } from "@app/types/modules/screens/dto";
import type { SectionImageQuery } from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { isPlatformAdmin } from "@app/utils/roles";
import { SECOND } from "@app/utils/time";
import { AppError, forbidden, notFound } from "../../../common/errors";
import { env } from "../../../config/env";
import { afterCommit, type Executor, type Grant, inTransaction } from "../../../db/tenant";
import { accessOf, allows } from "../../access";
import { type Caller, reachOf } from "../../auth";
import {
  type BoardRow,
  type FolderChange,
  folderChangedHook,
  liveBoardsOf,
  requireBoard,
} from "../../boards";
import { ownerUserRoles } from "../../organizations";
import { projectTarget } from "../../projects";
import {
  type ObjectKey,
  StorageFailed,
  type StoragePurpose,
  StorageRefused,
  storage,
} from "../../storage";
import { boardToken } from "../addresses";
import { boundsOf, holdBounds, type Writing } from "../queries";

/** A write made from a file as it was read, refused once another wrote it since. */
export const fileChanged = (file: string) =>
  new AppError(
    `The ${file} changed since it was read: read it again, then redo the change on what it holds now`,
    "REVISION_CHANGED",
  );

/** A file is at the path of a write that goes over none (`Writing.over`). */
export class FileTaken extends Error {}

/**
 * A part or the variables sheet, which no person's version guards as it does a screen, written under
 * its lock: a link goes over what it wrote itself last, and over someone else's only with the `base`
 * it read, or when its sender asked to write over whatever is there. The same content again, a write
 * whose answer was lost, passes.
 */
export function judgeOver(
  file: string,
  held: { fileSha256: string; writtenByAgentLinkId: string | null } | null,
  sha256: string,
  { linkId, base, over }: Writing,
): void {
  if (held && over === "none") throw new FileTaken();
  if (over === "any" || held?.fileSha256 === sha256) return;
  if (base !== undefined) {
    if (held?.fileSha256 !== base) throw fileChanged(file);
    return;
  }
  if (held && held.writtenByAgentLinkId !== linkId) throw writtenByAnother(file);
}

export const writtenByAnother = (file: string) =>
  new AppError(
    `Someone else wrote the ${file} last: read it, redo your change on what it holds now, then write it with \`base\`, the SHA-256 that read gives`,
    "REVISION_CHANGED",
  );

export const screenGone = () => notFound("No such screen", "SCREEN_NOT_FOUND");

/**
 * A screen, a part, the variables sheet and an asset are written by an agent alone
 * (Screens): its link, which the write records.
 * Read after the person's access, so a board they may not reach answers as none.
 */
function writerOf(caller: Caller, refusal: string): string {
  if (!caller.agent) throw forbidden(refusal);
  return caller.agent.linkId;
}

/** The board to write a screen or a part on: `edit`, its person's, and the link writing. */
export async function requireScreenWriter(
  caller: Caller,
  boardId: string,
  /** BRD-50: a change made by hand on the board, by whoever may change it, an agent or not. */
  byHand = false,
): Promise<{ board: BoardRow; linkId: string | null }> {
  const { board } = await requireBoard(caller, boardId, "edit");
  if (byHand) return { board, linkId: caller.agent?.linkId ?? null };
  return { board, linkId: writerOf(caller, "A screen is written by an agent") };
}

/** A live project the caller reaches with `needed`; one they may not reach answers as none. */
export async function requireProject(caller: Caller, projectId: string, needed: Access) {
  const gone = () => notFound("No such project", "PROJECT_NOT_FOUND");
  const project = await projectTarget(caller.grant, projectId);
  if (!project || project.archived) throw gone();
  const access = await accessOf(caller.grant, reachOf(caller), { kind: "project", id: projectId });
  if (access === null) throw gone();
  if (!allows(access, needed)) throw forbidden("Your access does not allow this");
  return project;
}

/** Whether the caller may change what a project's boards share, asked without a refusal. */
export async function mayEditProject(caller: Caller, projectId: string): Promise<boolean> {
  const access = await accessOf(caller.grant, reachOf(caller), { kind: "project", id: projectId });
  return access !== null && allows(access, "edit");
}

/**
 * The project whose variables sheet or assets are written: `edit`, its person's, and the project
 * itself in the link's scope (§2.5: a board's entry reads the sheet and writes none).
 */
export async function requireProjectWriter(caller: Caller, projectId: string) {
  await requireProject(caller, projectId, "edit");
  return { linkId: writerOf(caller, "A project's variables and assets are written by an agent") };
}

/** The token a board's files are served under, for its screens' addresses. */
export function tokenOf(grant: Grant, board: { id: string; projectId: string }): string {
  return boardToken({
    organizationId: grant.organizationId,
    boardId: board.id,
    projectId: board.projectId,
  });
}

/** The files of one request that the store is asked for at once: read, then written or copied. */
export const READS = 16;
export const STORES = 8;

export interface StoredFile {
  key: ObjectKey;
  sha256: string;
  bytes: number;
}

/** What the store refused or failed, answered by its code; anything else thrown as it is. */
export function answered(
  error: unknown,
  most: number = SCREEN_LIMITS.fileBytes,
  otherRefusal?: () => AppError,
): never {
  if (error instanceof StorageRefused) {
    if (error.refusal === "too_large") throw tooLarge(most);
    if (error.refusal === "type_refused") throw typeRefused();
    if (otherRefusal) throw otherRefusal();
  }
  if (error instanceof StorageFailed)
    throw new AppError("The file store is unavailable", "SERVICE_UNAVAILABLE");
  throw error;
}

/** Stores a file before the row naming it, outside any transaction; a refusal answered by its code. */
export async function storeFile(
  grant: Grant,
  purpose: StoragePurpose,
  bytes: Uint8Array,
  mediaType: string,
): Promise<StoredFile> {
  try {
    const stored = await storage.store(grant, purpose, { bytes, mediaType });
    return { key: stored.key, sha256: stored.sha256, bytes: stored.bytes };
  } catch (error) {
    answered(error);
  }
}

/** A stored file copied by the store itself into `to`'s organization, the store's failure answered 503. */
export async function copyStored(
  from: Grant,
  to: Grant,
  purpose: StoragePurpose,
  key: ObjectKey,
): Promise<StoredFile> {
  try {
    const stored = await storage.copy(from, to, purpose, key);
    return { key: stored.key, sha256: stored.sha256, bytes: stored.bytes };
  } catch (error) {
    answered(error);
  }
}

/** Reads a stored file whole, the store's failure answered 503. */
export async function readFile(
  grant: Grant,
  purpose: StoragePurpose,
  key: ObjectKey,
): Promise<Uint8Array> {
  try {
    return await storage.read(grant, purpose, key);
  } catch (error) {
    answered(error);
  }
}

/** A screen's file, a part's, or one a proposal keeps, as text. */
export const readHtml = async (grant: Grant, key: ObjectKey) =>
  new TextDecoder().decode(await readFile(grant, "screens.file", key));

/**
 * How long a caller that asks to wait is held for an image, and how often it is looked at again.
 * Under the 30 s the web's proxy gives an answer (`BROWSER_TIMEOUT_MS`) and the API its requests as
 * it stops (`index.ts`). Changed by a test alone.
 */
export const IMAGE_WAIT = { withinMs: 20 * SECOND, everyMs: 500 };

/**
 * An image as `read` finds it, read again while its drawing is owed when the caller waits, then its
 * bytes when the caller asks for them. `read` judges the access each time, so one withdrawn
 * meanwhile refuses the answer. `key` is the object drawn, `null` while none is; `waiting` whether
 * a drawing may still come: one given up on is answered at once. `isAwaited` once a call that waits,
 * at its first reading: what is owed is then drawn first (`drawFirst`).
 */
export async function onceDrawn(
  grant: Grant,
  { embed = false, wait = false }: SectionImageQuery,
  read: (
    isAwaited: boolean,
  ) => Promise<{ image: Omit<ImageDTO, "data">; key: ObjectKey | null; waiting: boolean }>,
): Promise<ImageDTO> {
  const until = performance.now() + IMAGE_WAIT.withinMs;
  let { image, key, waiting } = await read(wait);
  while (wait && waiting && performance.now() + IMAGE_WAIT.everyMs <= until) {
    await Bun.sleep(IMAGE_WAIT.everyMs);
    ({ image, key, waiting } = await read(false));
  }
  const data = embed && key ? base64Of(await readFile(grant, "screens.image", key)) : null;
  return { ...image, data };
}

/** A stored file's bytes as an answer's JSON carries them. */
export const base64Of = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

export const tooLarge = (limit: number) =>
  new AppError(`The file is larger than ${limitText(limit)}`, "FILE_TOO_LARGE");

export const typeRefused = () =>
  new AppError("The file is none of the types this route takes", "FILE_TYPE_REFUSED");

/** In the decimal units the bounds are set in (`SCREEN_LIMITS`), as a person's disk shows them. */
function limitText(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb >= 1 ? `${Math.round(mb * 10) / 10} MB` : `${Math.round(bytes / 1000)} KB`;
}

/** An organization whose owner is a platform admin has no bound (the beta). */
export async function isUnbounded(grant: Grant, tx?: Executor): Promise<boolean> {
  return (await ownerUserRoles(grant.organizationId, tx)).some((role) => isPlatformAdmin(role));
}

/**
 * 5,000 shown screens and 5 GB of files an organization, unless unbounded; `boundsOf` says what counts.
 * Read by `screens` alone: its writes, the restore of what holds screens, a version's restore
 * (`restoreFromVersion`). The organization's writes judge it one at a time (`holdBounds`), so two
 * writes at once on the last place cannot both pass.
 */
export async function assertWithinBounds(
  grant: Grant,
  addedBytes: number,
  addedScreens: number,
  tx: Executor,
): Promise<void> {
  const held = await passedBounds(grant, addedBytes, addedScreens, tx);
  if (held) throw boundsReached(held);
}

/**
 * The same judgment before the store is written or copies anything, so what is refused never took
 * its disk. Neither lock nor transaction, which no call to the store may stand in: two sends at once
 * may both pass here, `assertWithinBounds` lets one through, and the other's file is the sweep's.
 */
export async function assertRoomFor(
  grant: Grant,
  addedBytes: number,
  addedScreens = 0,
): Promise<void> {
  if ((addedBytes <= 0 && addedScreens <= 0) || (await isUnbounded(grant))) return;
  const held = await boundsOf(grant);
  if (passes(held, addedBytes, addedScreens)) throw boundsReached(held);
}

const boundsReached = (held: { screens: number; bytes: number }) =>
  forbidden(
    [
      `The organization is full: it holds ${held.screens} of ${SCREEN_LIMITS.boundScreens} screens and ${gigabytes(held.bytes)} of ${gigabytes(SCREEN_LIMITS.boundBytes)} GB of files.`,
      env.BOUNDS_PHONE ? `For more room, call ${env.BOUNDS_PHONE}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
    "ORGANIZATION_BOUNDS_REACHED",
  );

const passes = (held: { screens: number; bytes: number }, bytes: number, screens: number) =>
  held.screens + Math.max(0, screens) > SCREEN_LIMITS.boundScreens ||
  held.bytes + Math.max(0, bytes) > SCREEN_LIMITS.boundBytes;

/**
 * What the organization holds when what is added would pass its bounds, `null` when it fits:
 * `assertWithinBounds`' judgment, which a restore asks before it writes (`wouldRestore`).
 */
export async function passedBounds(
  grant: Grant,
  addedBytes: number,
  addedScreens: number,
  tx: Executor,
): Promise<{ screens: number; bytes: number } | null> {
  if (addedBytes <= 0 && addedScreens <= 0) return null;
  if (await isUnbounded(grant, tx)) return null;
  await holdBounds(grant, tx);
  const held = await boundsOf(grant, tx);
  return passes(held, addedBytes, addedScreens) ? held : null;
}

function gigabytes(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(2).replace(/\.?0+$/, "");
}

/** The UTF-8 bytes of a text, bounded; one that holds a null character, which no page does, is refused. */
export function boundedText(text: string, limit: number): Uint8Array {
  if (text.includes("\0"))
    throw new AppError("The file holds a null character: take it out", "VALIDATION_ERROR");
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > limit) throw tooLarge(limit);
  return bytes;
}

/**
 * Tells the rooms of the boards a file of their synced folder changed, after the write commits, never inside it, nor when it rolls back: a project's sheet or asset to each live board of
 * the project, whose links read it (§2.5).
 */
export async function tellFolders(
  grant: Grant,
  where: { boardId: string } | { projectId: string },
  change: Omit<FolderChange, "boardIds">,
): Promise<void> {
  const boardIds =
    "boardId" in where
      ? [where.boardId]
      : (await liveBoardsOf(grant, [where.projectId])).map((board) => board.id);
  if (boardIds.length === 0) return;
  const tell = () => folderChangedHook.get()(grant, { ...change, boardIds });
  // A route's work runs in its request's transaction (`defineRoute`): told once that commits.
  if (inTransaction()) afterCommit(tell);
  else tell();
}

/** The one of that id or that name, on the board: refused, and why, when none or several have it. */
export function oneCalled<T extends { id: string; name: string }>(
  what: string,
  called: string,
  among: readonly T[],
): T {
  const found = among.filter((one) => one.id === called || one.name === called);
  const [first] = found;
  if (first && found.length === 1) return first;
  throw new AppError(
    first
      ? `${found.length} ${what}s are named "${called}": give its id`
      : `the board has no ${what} "${called}"`,
    "VALIDATION_ERROR",
  );
}
