import type { UploadAddressDTO } from "@app/types/modules/screens/dto";
import type { UploadAddressQuery } from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { SECOND } from "@app/utils/time";
import { AppError } from "../../../common/errors";
import { type AuditActor, agentActor, personActor } from "../../audit";
import type { Caller } from "../../auth";
import { PARTS_WINDOW_SECONDS, StorageFailed, StorageRefused, storage } from "../../storage";
import {
  readUploadToken,
  type UploadActor,
  type UploadAddress,
  uploadToken,
  uploadUrl,
} from "../addresses";
import { assetOfAddress, grantOfAddress } from "../queries";
import { sniffType, sniffVideo } from "../sniff";
import { spendPaced, spendUpload } from "./budget";
import { assertRoomFor, requireProjectWriter, tooLarge, typeRefused } from "./common";
import { nameAsset, typeOfName } from "./files";
import { sender } from "./sender";

/**
 * An asset sent in raw bytes rather than in base64: an
 * address of the screens' origin, signed for one object of the type and size asked, which a `PUT`
 * of those bytes fills, read as a stream and stored a part at a time. Nothing of the file passes
 * through an agent's conversation, and the API never holds more than one part of it.
 */

/** How long an upload address takes its bytes: time for a slow link to send a video. */
const ADDRESS_SECONDS = 30 * 60;

/** Said to a sender whose file was still coming when its window closed. */
export const TOO_SLOW = `The file took more than ${PARTS_WINDOW_SECONDS / 60} minutes to arrive: send it again over a faster link`;

const isVideo = (mediaType: string) => mediaType.startsWith("video/");

/** The address an asset's bytes go to, once, for the person or the agent asking. */
export async function uploadAddress(
  caller: Caller,
  projectId: string,
  query: UploadAddressQuery,
): Promise<UploadAddressDTO> {
  const { grant } = caller;
  await requireProjectWriter(caller, projectId);
  const mediaType = query.mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (typeOfName(query.name) !== mediaType) throw typeRefused();
  const bound = isVideo(mediaType) ? SCREEN_LIMITS.videoBytes : SCREEN_LIMITS.fileBytes;
  if (query.size > bound) throw tooLarge(bound);
  const actor: UploadActor =
    caller.actor.kind === "agent"
      ? {
          kind: "agent",
          id: caller.actor.id,
          linkId: caller.actor.linkId,
          label: caller.actor.label,
        }
      : {
          kind: "person",
          id: caller.actor.id,
          label: caller.actor.label,
          impersonatedBy: caller.actor.impersonatedBy,
        };
  const address: UploadAddress = {
    organizationId: grant.organizationId,
    projectId,
    name: query.name,
    mediaType,
    size: query.size,
    key: storage.newKey(grant, "screens.asset"),
    actor,
  };
  const url = uploadUrl(uploadToken(address, ADDRESS_SECONDS));
  return {
    path: `assets/${query.name}`,
    url,
    method: "PUT",
    headers: { "Content-Type": mediaType },
    size: query.size,
    expiresAt: new Date(Date.now() + ADDRESS_SECONDS * SECOND).toISOString(),
    command: `curl --fail-with-body --upload-file "<file>" -H "Content-Type: ${mediaType}" "${url}"`,
  };
}

/** What the screens' origin answers a `PUT` to an upload address. */
export interface Received {
  status: number;
  body: { path: string; sha256: string; size: number } | { code: string; detail: string };
}

const refused = (status: number, code: string, detail: string): Received => ({
  status,
  body: { code, detail },
});

function actorOf(actor: UploadActor): AuditActor {
  return actor.kind === "agent"
    ? agentActor({ id: actor.linkId, name: actor.label }, actor.id)
    : personActor({ id: actor.id, name: actor.label, email: "" }, actor.impersonatedBy);
}

/** Whether the link that asked still sends to the project; a person's address is theirs until it expires. */
const stillOpens = async ({ actor, organizationId, projectId }: UploadAddress): Promise<boolean> =>
  actor.kind !== "agent" ||
  (await sender(organizationId, actor.linkId, (caller) =>
    requireProjectWriter(caller, projectId),
  )) !== null;

const closed = () => refused(403, "FORBIDDEN", "This agent link no longer opens this project");

/**
 * An asset's raw bytes, at the address its token names: refused unless of the type and the exact size
 * it was asked for, its bytes read as that type; then written as `PUT
 * /api/v1/projects/{id}/assets/{name}` writes one, within the organization's bounds, audited as the
 * one who asked. A token fills one object: sent again, it is refused, whatever happened the first time.
 */
export async function receiveAsset(
  token: string,
  request: {
    contentType: string | null;
    contentLength: string | null;
    body: ReadableStream<Uint8Array> | null;
  },
): Promise<Received> {
  const address = readUploadToken(token);
  if (!address)
    return refused(404, "UPLOAD_ADDRESS_UNKNOWN", "This upload address is unknown or expired");
  const contentType = request.contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (contentType !== address.mediaType)
    return refused(415, "FILE_TYPE_REFUSED", `Send it as Content-Type: ${address.mediaType}`);
  if (request.contentLength !== null && Number(request.contentLength) !== address.size)
    return refused(413, "FILE_TOO_LARGE", `This address takes ${address.size} bytes exactly`);
  if (!request.body) return refused(400, "VALIDATION_ERROR", "Send the file's bytes as the body");
  const grant = grantOfAddress(address.organizationId);
  // The link as it stands now, not as it stood when it asked: withdrawn since, it sends nothing.
  if (!(await stillOpens(address))) return closed();
  const key = storage.partsKeyOf(grant, "screens.asset", address.key);
  if (!key)
    return refused(404, "UPLOAD_ADDRESS_UNKNOWN", "This upload address is unknown or expired");
  try {
    const linkId = address.actor.kind === "agent" ? address.actor.linkId : null;
    if (linkId) await spendPaced(linkId, address.organizationId);
    const held = await assetOfAddress(address.organizationId, address.projectId, address.name);
    await assertRoomFor(grant, address.size - (held?.sizeBytes ?? 0));
    if (linkId) await spendUpload(linkId, address.size);
  } catch (error) {
    // The address took nothing: it is good for its file still.
    if (error instanceof AppError) return refused(error.statusCode, error.code, error.message);
    throw error;
  }
  let stored: Awaited<ReturnType<typeof storage.receive>>;
  try {
    stored = await storage.receive(
      grant,
      "screens.asset",
      key,
      request.body,
      { bytes: address.size, mediaType: address.mediaType },
      isVideo(address.mediaType) ? sniffVideo : sniffType,
    );
  } catch (error) {
    if (error instanceof StorageRefused) {
      if (error.refusal === "used")
        return refused(409, "UPLOAD_ADDRESS_USED", "This upload address took its file already");
      if (error.refusal === "too_large" || error.refusal === "declared_mismatch")
        return refused(413, "FILE_TOO_LARGE", `This address takes ${address.size} bytes exactly`);
      if (error.refusal === "type_refused")
        return refused(415, "FILE_TYPE_REFUSED", `The bytes are no ${address.mediaType}`);
      if (error.refusal === "upload_unknown") return refused(408, "UPLOAD_TOO_SLOW", TOO_SLOW);
    }
    if (error instanceof StorageFailed)
      return refused(503, "SERVICE_UNAVAILABLE", "The file store is unavailable");
    throw error;
  }
  // Its bytes may have taken minutes: judged again before anything is named.
  if (!(await stillOpens(address))) return closed();
  try {
    const answer = await nameAsset(grant, actorOf(address.actor), address.projectId, address.name, {
      ...stored,
      mediaType: stored.mediaType,
    });
    if (!answer) throw new Error("An asset written over is always written");
    return { status: 201, body: answer };
  } catch (error) {
    if (error instanceof AppError && error.code === "ORGANIZATION_BOUNDS_REACHED")
      return refused(403, error.code, error.message);
    throw error;
  }
}
