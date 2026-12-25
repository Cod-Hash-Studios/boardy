import type { Grant } from "../../db/tenant";

/**
 * Takes a grant, never a string, so no one can listen on an organization
 * nobody granted, such as a session's stale active organization.
 */
export function channelOf(grant: Grant): string {
  return `org_${grant.organizationId.replaceAll("-", "").toLowerCase()}`;
}
