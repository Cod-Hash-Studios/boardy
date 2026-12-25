import { may } from "@app/utils/permissions";
import { afterCommit, withTransaction } from "../../db/tenant";
import {
  type DeletedOrganization,
  deleteOrganizationIfRole,
  deleteOrganizations,
} from "../organizations";
import { recordPlatformEvent } from "./platform-events";
import { authRefusal, organizationNotFound } from "./refusal";

/**
 * Marks organizations deleted for the worker to purge. A platform event records it,
 * since the organization's audit entries go with it.
 */
export async function deleteOrganizationsAs(
  ids: string[],
  actor: { id: string } | null,
  detail?: { reason: string },
): Promise<DeletedOrganization[]> {
  return withTransaction(async () => {
    const deleted = await deleteOrganizations(ids);
    recordDeletions(deleted, actor, detail);
    return deleted;
  });
}

function recordDeletions(
  deleted: DeletedOrganization[],
  actor: { id: string } | null,
  detail?: { reason: string },
): void {
  afterCommit(() => {
    for (const organization of deleted) {
      recordPlatformEvent("platform.organization_deleted", {
        actorId: actor?.id ?? null,
        targetId: organization.id,
        ...(detail ? { detail } : {}),
      });
    }
  });
}

export type OrganizationDeleter = { user: { id: string; name: string; email: string } } | null;

/**
 * Replaces Better Auth's handler, which deletes everything the organization owns in one cascading statement.
 * Another organization's id answers as a missing one, races included.
 */
export async function deleteOrganizationOnRequest(
  session: OrganizationDeleter,
  body: Record<string, unknown> | undefined,
): Promise<DeletedOrganization> {
  if (!session) throw authRefusal("UNAUTHORIZED", "Sign in first");
  const organizationId = typeof body?.organizationId === "string" ? body.organizationId : null;
  if (!organizationId) throw authRefusal("VALIDATION_ERROR", "Invalid organizationId");
  const { user } = session;
  const result = await withTransaction(async () => {
    // The role is read under the locks the deletion holds to commit, so a concurrent role change cannot slip by.
    const marked = await deleteOrganizationIfRole(user.id, organizationId, (role) => {
      // Left since the hook's check.
      if (role === null) throw organizationNotFound();
      if (!may("deleteOrganization", role)) {
        throw authRefusal("FORBIDDEN", "Insufficient role in the organization");
      }
    });
    // Deleted by another request meanwhile.
    if (!marked) throw organizationNotFound();
    recordDeletions([marked.deleted], { id: user.id });
    return marked;
  });
  return result.deleted;
}
