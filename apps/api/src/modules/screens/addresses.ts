import type { TakeBackInput } from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { sameInConstantTime } from "@app/utils/secrets";
import { mac } from "../../common/signatures";
import { env } from "../../config/env";

/**
 * The signed addresses of the screens' origin. A board's address signs its organization, its board,
 * its project and an expiry; every file of the board is served under it, so a screen's relative
 * addresses (`assets/logo.png`, `fonts/inter.css`, `parts/nav.html`, `variables.css`) resolve
 * beside it. An export's address signs the export alone, for its 24 hours.
 *
 * The expiry is rounded up to a window, so a page read twice within it answers the same address and
 * a browser's cache holds: an address lives `SCREEN_LIMITS.addressSeconds` at least, half as long again
 * at most.
 */

const WINDOW_SECONDS = SCREEN_LIMITS.addressSeconds / 2;

export interface BoardAddress {
  organizationId: string;
  boardId: string;
  projectId: string;
  /** Unix seconds. */
  expires: number;
}

/** Outside production, derived from the auth secret, so a fresh checkout serves screens. */
function secret(): string {
  return (
    env.SCREENS_SIGNING_SECRET ?? mac(env.BETTER_AUTH_SECRET, "screens-origin").toString("hex")
  );
}

const encode = (text: string) => Buffer.from(text).toString("base64url");
const sign = (payload: string) => mac(secret(), payload).toString("base64url");

/** A token of ours: what it says, for anyone to read, and the signature no one else can write. */
function sealed(text: string): string {
  const payload = encode(text);
  return `${payload}.${sign(payload)}`;
}

/** What a token says, or `null` when its signature fails. */
function opened(token: string): string | null {
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  if (!sameInConstantTime(signature, sign(payload))) return null;
  return Buffer.from(payload, "base64url").toString();
}

/** The object a token of this kind says, or `null` when its signature fails or it expired. */
function openedObject(
  token: string,
  kind: number | string,
  now: number,
): Record<string, unknown> | null {
  const text = opened(token);
  if (text === null) return null;
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof read !== "object" || read === null) return null;
  const { v, expires, ...said } = read as Record<string, unknown>;
  return v === kind && typeof expires === "number" && expires * 1000 > now ? said : null;
}

function expiryFrom(now: number, seconds: number, windowed: boolean): number {
  const at = Math.floor(now / 1000) + seconds;
  return windowed ? Math.ceil(at / WINDOW_SECONDS) * WINDOW_SECONDS : at;
}

/** The token under which a board's files are served. */
export function boardToken(address: Omit<BoardAddress, "expires">, now = Date.now()): string {
  const expires = expiryFrom(now, SCREEN_LIMITS.addressSeconds, true);
  return sealed(`b.${address.organizationId}.${address.boardId}.${address.projectId}.${expires}`);
}

/** What a token signed, or `null` when its signature fails or it expired. */
export function readBoardToken(token: string, now = Date.now()): BoardAddress | null {
  const parts = opened(token)?.split(".");
  if (parts?.length !== 5 || parts[0] !== "b") return null;
  const [, organizationId, boardId, projectId, expiresText] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  const expires = Number(expiresText);
  if (!Number.isInteger(expires) || expires * 1000 <= now) return null;
  return { organizationId, boardId, projectId, expires };
}

/**
 * A page of one proposal, as a client's link shows it (PRP-19): that page and what it loads, alone.
 * It names no organization, board or project, which the link does for the server only.
 */
export interface ClientAddress {
  linkId: string;
  proposalId: string;
  screenId: string;
  /** Unix seconds. */
  expires: number;
}

export function clientToken(address: Omit<ClientAddress, "expires">, now = Date.now()): string {
  const { linkId, proposalId, screenId } = address;
  const expires = expiryFrom(now, SCREEN_LIMITS.addressSeconds, true);
  return sealed(`c.${linkId}.${proposalId}.${screenId}.${expires}`);
}

/** What a client's page signed, or `null` when its signature fails or it expired. */
export function readClientToken(token: string, now = Date.now()): ClientAddress | null {
  const [kind, linkId, proposalId, screenId, end, ...more] = opened(token)?.split(".") ?? [];
  if (kind !== "c" || !linkId || !proposalId || !screenId || more.length > 0) return null;
  const expires = Number(end);
  if (!Number.isInteger(expires) || expires * 1000 <= now) return null;
  return { linkId, proposalId, screenId, expires };
}

/**
 * A published prototype, whose files are served as a board's are: what it shows alone, and nothing
 * once it is cut (BRD-71).
 */
export interface PublicationAddress {
  organizationId: string;
  publicationId: string;
  /** Unix seconds. */
  expires: number;
}

/** The token a published prototype's screens are served under, in the place of their board's. */
export function publicationToken(
  { organizationId, publicationId }: Omit<PublicationAddress, "expires">,
  now = Date.now(),
): string {
  const expires = expiryFrom(now, SCREEN_LIMITS.addressSeconds, true);
  return sealed(`p.${organizationId}.${publicationId}.${expires}`);
}

/** What a published prototype's token signed, or `null` when its signature fails or it expired. */
export function readPublicationToken(token: string, now = Date.now()): PublicationAddress | null {
  const [kind, organizationId, publicationId, end, ...more] = opened(token)?.split(".") ?? [];
  if (kind !== "p" || !organizationId || !publicationId || more.length > 0) return null;
  const expires = Number(end);
  if (!Number.isInteger(expires) || expires * 1000 <= now) return null;
  return { organizationId, publicationId, expires };
}

/** A board's version, whose screens are served as they were (HIS-09), under its board's own files. */
export interface VersionAddress extends BoardAddress {
  versionId: string;
}

export function versionToken(address: Omit<VersionAddress, "expires">, now = Date.now()): string {
  const { organizationId, boardId, projectId, versionId } = address;
  const expires = expiryFrom(now, SCREEN_LIMITS.addressSeconds, true);
  return sealed(`v.${organizationId}.${boardId}.${projectId}.${versionId}.${expires}`);
}

/** What a version's token signed, or `null` when its signature fails or it expired. */
export function readVersionToken(token: string, now = Date.now()): VersionAddress | null {
  const [kind, organizationId, boardId, projectId, versionId, end, ...more] =
    opened(token)?.split(".") ?? [];
  if (kind !== "v" || !organizationId || !boardId || !projectId || !versionId || more.length > 0)
    return null;
  const expires = Number(end);
  if (!Number.isInteger(expires) || expires * 1000 <= now) return null;
  return { organizationId, boardId, projectId, versionId, expires };
}

/** What a video's upload in parts is named by between its parts, signed: a client changes none of it. */
export interface VideoUpload {
  organizationId: string;
  boardId: string;
  key: string;
  upload: string;
  /** The video's size as declared, in bytes: which part is its last. */
  size: number;
}

/** Signed for as long as an upload in parts may take (`PARTS_WINDOW_SECONDS`). */
export function videoUploadToken(upload: VideoUpload, seconds: number, now = Date.now()): string {
  const expires = expiryFrom(now, seconds, false);
  return sealed(JSON.stringify({ v: 1, ...upload, expires }));
}

/** What an upload's token signed, or `null` when its signature fails or it expired. */
export function readVideoUploadToken(token: string, now = Date.now()): VideoUpload | null {
  const { organizationId, boardId, key, upload, size } = openedObject(token, 1, now) ?? {};
  if (
    typeof organizationId !== "string" ||
    typeof boardId !== "string" ||
    typeof key !== "string" ||
    typeof upload !== "string" ||
    typeof size !== "number"
  )
    return null;
  return { organizationId, boardId, key, upload, size };
}

/** Seals what takes a change of a screen back (BRD-59): one screen's file, and what it held there. */
export const takeBackSeal = (
  screen: { boardId: string; path: string },
  { sha256, start, end, text }: Omit<TakeBackInput, "seal">,
): string =>
  sign(JSON.stringify(["take-back", screen.boardId, screen.path, sha256, start, end, text]));

export const sealsTakeBack = (screen: { boardId: string; path: string }, undo: TakeBackInput) =>
  sameInConstantTime(undo.seal, takeBackSeal(screen, undo));

/** Who asked for an upload address, as the asset's audit entry names them. */
export type UploadActor =
  | { kind: "person"; id: string; label: string; impersonatedBy: string | null }
  | { kind: "agent"; id: string; linkId: string; label: string };

/** What an upload address lets in, once, signed: a client changes none of it. */
export interface UploadAddress {
  organizationId: string;
  projectId: string;
  name: string;
  mediaType: string;
  size: number;
  key: string;
  actor: UploadActor;
}

/** The token of an address that takes an asset's raw bytes (`PUT /u/<token>`). */
export function uploadToken(address: UploadAddress, seconds: number, now = Date.now()): string {
  const expires = expiryFrom(now, seconds, false);
  return sealed(JSON.stringify({ v: "u1", ...address, expires }));
}

/** What an upload address signed, or `null` when its signature fails or it expired. */
export function readUploadToken(token: string, now = Date.now()): UploadAddress | null {
  const address = openedObject(token, "u1", now) as
    | (Record<string, unknown> & UploadAddress)
    | null;
  if (!address) return null;
  const actor = address.actor as UploadActor | undefined;
  const strings = [
    address.organizationId,
    address.projectId,
    address.name,
    address.mediaType,
    address.key,
    actor?.id,
    actor?.label,
  ];
  if (strings.some((one) => typeof one !== "string") || typeof address.size !== "number")
    return null;
  if (actor?.kind !== "person" && actor?.kind !== "agent") return null;
  return address;
}

/** What the address of a batch of files signs: the link that sends them, read again at each file. */
export interface BatchAddress {
  organizationId: string;
  linkId: string;
  boardId: string;
  overwrite: boolean;
}

/** The flag, the expiry in Unix seconds, then the three ids: a fixed length, so short to type. */
const BATCH_BYTES = 1 + 4 + 3 * 16;
/** Half of a SHA-256: 128 bits, past any guess within the half hour a token lives. */
const BATCH_MAC_BYTES = 16;

/** Its own words before the payload, so no other address's signature is ever one of these. */
const batchMac = (payload: Buffer) =>
  mac(secret(), `upload-batch.${payload.toString("base64url")}`).subarray(0, BATCH_MAC_BYTES);

/** The token of an address that takes a batch of files (`PUT /u/<token>/<name>`). */
export function batchToken(address: BatchAddress, seconds: number, now = Date.now()): string {
  const payload = Buffer.alloc(BATCH_BYTES);
  payload.writeUInt8(address.overwrite ? 1 : 0, 0);
  payload.writeUInt32BE(expiryFrom(now, seconds, false), 1);
  [address.organizationId, address.linkId, address.boardId].forEach((id, index) => {
    payload.write(id.replaceAll("-", ""), 5 + 16 * index, "hex");
  });
  return Buffer.concat([payload, batchMac(payload)]).toString("base64url");
}

/** What the address of a batch signed, or `null` when its signature fails or it expired. */
export function readBatchToken(token: string, now = Date.now()): BatchAddress | null {
  const bytes = Buffer.from(token, "base64url");
  if (bytes.length !== BATCH_BYTES + BATCH_MAC_BYTES) return null;
  const payload = bytes.subarray(0, BATCH_BYTES);
  if (!sameInConstantTime(bytes.subarray(BATCH_BYTES), batchMac(payload))) return null;
  if (payload.readUInt32BE(1) * 1000 <= now) return null;
  const id = (index: number) =>
    payload
      .toString("hex", 5 + 16 * index, 21 + 16 * index)
      .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  return {
    organizationId: id(0),
    linkId: id(1),
    boardId: id(2),
    overwrite: payload.readUInt8(0) === 1,
  };
}

/** The address of the screens' origin a token takes raw bytes at. */
export function uploadUrl(token: string): string {
  return `${new URL(env.SCREENS_ORIGIN).origin}/u/${token}`;
}

/** A board's file, its path relative to the board: `home.html`, `assets/logo.png`, `files/<id>`. */
export function boardFileUrl(token: string, path: string): string {
  return `${new URL(env.SCREENS_ORIGIN).origin}/b/${token}/${path}`;
}

/** A file under a client's page: the page itself, or what it loads beside it. */
export function clientFileUrl(address: Omit<ClientAddress, "expires">, path: string): string {
  return `${new URL(env.SCREENS_ORIGIN).origin}/c/${clientToken(address)}/${path}`;
}

export interface ExportAddress {
  organizationId: string;
  exportId: string;
  expires: number;
}

/** An export's address, valid until the export's own expiry. */
export function exportToken(address: ExportAddress): string {
  return sealed(`x.${address.organizationId}.${address.exportId}.${address.expires}`);
}

export function readExportToken(token: string, now = Date.now()): ExportAddress | null {
  const parts = opened(token)?.split(".");
  if (parts?.length !== 4 || parts[0] !== "x") return null;
  const [, organizationId, exportId, expiresText] = parts as [string, string, string, string];
  const expires = Number(expiresText);
  if (!Number.isInteger(expires) || expires * 1000 <= now) return null;
  return { organizationId, exportId, expires };
}

export function exportUrl(token: string, fileName: string): string {
  return `${new URL(env.SCREENS_ORIGIN).origin}/x/${token}/${encodeURIComponent(fileName)}`;
}
