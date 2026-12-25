import { isUuid } from "@app/types";
import type { Grant } from "../../db/tenant";

declare const STORED: unique symbol;

/**
 * `<organization>/<purpose>/<uuid>`, or `uploads/<organization>/<purpose>/<uuid>` for a
 * client's upload. Tenants share one bucket, so only this file makes a key, from a grant,
 * and a cast to it elsewhere is refused. Every store read also
 * checks the key against its grant (`ownedBy()`), whatever the row's tenancy.
 */
export type ObjectKey = string & { readonly [STORED]: true };

/**
 * Only presigned `PUT`s write here, so a `store()` key is never confirmed as an upload. The
 * bucket's lifecycle rule on it expires an upload that landed after the sweep.
 */
export const UPLOAD_PREFIX = "uploads/";

export function keyFor(grant: Grant, purpose: string): ObjectKey {
  return `${grant.organizationId}/${purpose}/${crypto.randomUUID()}` as ObjectKey;
}

export function uploadKeyFor(grant: Grant, purpose: string): ObjectKey {
  return `${UPLOAD_PREFIX}${grant.organizationId}/${purpose}/${crypto.randomUUID()}` as ObjectKey;
}

/** Whether the id is one `crypto.randomUUID()` makes: version 4, in lowercase. */
const minted = (id: string) => isUuid(id) && id === id.toLowerCase() && id[14] === "4";

/** `null` unless the text is exactly a key `uploadKeyFor()` could have made for this grant and purpose. */
export function uploadKeyOf(grant: Grant, purpose: string, text: string): ObjectKey | null {
  const prefix = `${UPLOAD_PREFIX}${grant.organizationId}/${purpose}/`;
  if (!text.startsWith(prefix)) return null;
  return minted(text.slice(prefix.length)) ? (text as ObjectKey) : null;
}

/** `null` unless the text is exactly a key `keyFor()` could have made for this grant and purpose. */
export function storedKeyOf(grant: Grant, purpose: string, text: string): ObjectKey | null {
  const prefix = `${grant.organizationId}/${purpose}/`;
  if (!text.startsWith(prefix)) return null;
  return minted(text.slice(prefix.length)) ? (text as ObjectKey) : null;
}

/** Whether this file could have made the key, for any organization and one of the purposes. */
export function isObjectKey(text: string, purposes: readonly string[]): text is ObjectKey {
  const own = text.startsWith(UPLOAD_PREFIX) ? text.slice(UPLOAD_PREFIX.length) : text;
  const [organizationId = "", purpose = "", id = "", ...more] = own.split("/");
  return more.length === 0 && isUuid(organizationId) && purposes.includes(purpose) && minted(id);
}

/** Stored or uploaded. */
export function ownedBy(grant: Grant, key: ObjectKey): boolean {
  return (
    key.startsWith(`${grant.organizationId}/`) ||
    key.startsWith(`${UPLOAD_PREFIX}${grant.organizationId}/`)
  );
}
