import { isUuid } from "@app/types";
import { isInvitationOfMember, isMemberOfNamed, isMembershipOf } from "../organizations";
import { invitationNotFound, memberNotFound, organizationNotFound } from "./refusal";

export const FOREIGN_ROW_PATHS: ReadonlySet<string> = new Set([
  "/organization/remove-member",
  "/organization/update-member-role",
  "/organization/cancel-invitation",
]);

interface NamedRows {
  path: string;
  body: Record<string, unknown> | undefined;
  /** `null` when signed out: Better Auth refuses that itself. */
  session: { user: { id: string }; session: { activeOrganizationId?: string | null } } | null;
}

/**
 * Another organization's member or invitation answers exactly as an unknown id does.
 * Better Auth checks roles before it compares organizations, so its own refusal would reveal the row exists.
 */
export async function refuseForeignRows({ path, body, session }: NamedRows): Promise<void> {
  if (!session) return;
  if (path === "/organization/remove-member" || path === "/organization/update-member-role") {
    const named = path === "/organization/remove-member" ? body?.memberIdOrEmail : body?.memberId;
    // An address is looked up by Better Auth in the organization acted in.
    if (typeof named !== "string" || !isUuid(named)) return;
    const organizationId =
      (typeof body?.organizationId === "string" ? body.organizationId : undefined) ??
      session.session.activeOrganizationId;
    // Without one, Better Auth answers `NO_ACTIVE_ORGANIZATION`, which names no row.
    if (!organizationId) return;
    if (!(await isMembershipOf(named, organizationId))) throw memberNotFound();
    return;
  }
  if (path === "/organization/cancel-invitation") {
    const named = body?.invitationId;
    if (typeof named !== "string" || !isUuid(named)) return;
    if (!(await isInvitationOfMember(named, session.user.id))) throw invitationNotFound();
  }
}

/**
 * Every id and slug in the body and the query. Better Auth prefers the slug, so checking only
 * the first name found would let one's own id beside another's slug through.
 */
export function namedOrganizations(
  ...sources: (Record<string, unknown> | undefined)[]
): ({ id: string } | { slug: string })[] {
  const named: ({ id: string } | { slug: string })[] = [];
  for (const source of sources) {
    if (typeof source?.organizationId === "string") named.push({ id: source.organizationId });
    if (typeof source?.organizationSlug === "string") named.push({ slug: source.organizationSlug });
  }
  return named;
}

/**
 * An organization the caller is not in answers as one that does not exist, on every `/organization/*` endpoint.
 * One check covers endpoints an upgrade adds, where each of Better Auth's own refusals would reveal it exists.
 */
export async function refuseForeignOrganization({
  path,
  body,
  query,
  session,
}: {
  path: string;
  body: Record<string, unknown> | undefined;
  query: Record<string, unknown> | undefined;
  session: { user: { id: string } } | null;
}): Promise<void> {
  if (!session || !path.startsWith("/organization/")) return;
  for (const named of namedOrganizations(body, query))
    if (!(await isMemberOfNamed(session.user.id, named))) throw organizationNotFound();
}
