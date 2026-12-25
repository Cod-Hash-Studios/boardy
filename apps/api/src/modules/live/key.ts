import { sameInConstantTime } from "@app/utils/secrets";
import { mac } from "../../common/signatures";

/*
 * A tab's room key: `<claims>.<MAC>`, the claims naming the tab, its board, its organization and
 * its person, until a time. Signed, so any instance takes a move, whichever holds the room; short,
 * and given again at each heartbeat, so a tab whose access ended posts nothing for long.
 */

export interface RoomClaims {
  connection: string;
  boardId: string;
  organizationId: string;
  userId: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
}

const signed = (claims: string) => `live-room:${claims}`;

export function roomKey(claims: RoomClaims, secret: string): string {
  const body = Buffer.from(
    JSON.stringify([
      claims.connection,
      claims.boardId,
      claims.organizationId,
      claims.userId,
      claims.expiresAt,
    ]),
  ).toString("base64url");
  return `${body}.${mac(secret, signed(body)).toString("base64url")}`;
}

/**
 * The claims of a key this deployment signed and that has not expired, else `null`. Any of
 * `secrets` checks it, so a key signed just before a rotation still holds.
 */
export function claimsOf(key: string, secrets: readonly string[], now: number): RoomClaims | null {
  const [body, given, ...rest] = key.split(".");
  if (!body || !given || rest.length > 0) return null;
  const mine = Buffer.from(given, "base64url");
  if (!secrets.some((secret) => sameInConstantTime(mine, mac(secret, signed(body))))) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 5) return null;
  const [connection, boardId, organizationId, userId, expiresAt] = parsed as unknown[];
  if (
    typeof connection !== "string" ||
    typeof boardId !== "string" ||
    typeof organizationId !== "string" ||
    typeof userId !== "string" ||
    typeof expiresAt !== "number" ||
    expiresAt <= now
  )
    return null;
  return { connection, boardId, organizationId, userId, expiresAt };
}
