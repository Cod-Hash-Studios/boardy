import { isUuid } from "@app/types";
import { sameInConstantTime } from "@app/utils/secrets";
import { mac } from "../../common/signatures";

/*
 * `<userId>.<type>.<MAC>`. It never expires, since a mailbox keeps a
 * message for years.
 */

const signed = (userId: string, type: string) => `${userId}.${type}.email`;

export function unsubscribeToken(userId: string, type: string, secret: string): string {
  return `${userId}.${type}.${mac(secret, signed(userId, type)).toString("base64url")}`;
}

export function readUnsubscribeToken(
  token: string,
  secret: string,
): { userId: string; type: string } | null {
  const [userId, type, given, ...rest] = token.split(".");
  if (!userId || !type || !given || rest.length > 0) return null;
  if (!isUuid(userId) || !/^[a-z][a-z0-9_]*$/.test(type)) return null;
  const expected = mac(secret, signed(userId, type));
  return sameInConstantTime(Buffer.from(given, "base64url"), expected) ? { userId, type } : null;
}
