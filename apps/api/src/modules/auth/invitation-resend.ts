import { DEFAULT_ROLE, OWNER_ROLE } from "@app/types/modules/auth/enums";
import { may } from "@app/utils/permissions";
import { hasRole } from "@app/utils/roles";
import { AppError } from "../../common/errors";
import { reportError } from "../../common/observability";
import { grantAccess } from "../../db/tenant";
import { personActor } from "../audit";
import { sendInvitationEmail } from "../notifications";
import {
  memberRole,
  organizationSettings,
  pendingInvitationOf,
  refreshInvitation,
} from "../organizations";
import { localeFor } from "./email-locale";
import { authRefusal, invitationNotFound, organizationNotFound } from "./refusal";
import type { HookSession } from "./request-events";
import { limitInvitations } from "./throttles";

/**
 * `/organization/invite-member` with `resend: true`, answered by the `before` hook. Better Auth's own
 * resend mails after the answer and records nothing: this one mails within the request, so the inviter
 * learns of a refusal, then counts the expiry from now and records it. It spends the invitations' budget.
 */
export async function resendInvitation(
  session: HookSession | null,
  body: Record<string, unknown> | undefined,
  headers: Headers | undefined,
) {
  if (!session) throw authRefusal("UNAUTHORIZED", "Sign in first");
  const { user } = session;
  const organizationId =
    (typeof body?.organizationId === "string" ? body.organizationId : undefined) ??
    session.session.activeOrganizationId;
  const email = typeof body?.email === "string" ? body.email : null;
  if (!organizationId) throw organizationNotFound();
  if (!email) throw authRefusal("VALIDATION_ERROR", "Invalid email");
  const role = await memberRole(user.id, organizationId);
  if (role === null) throw organizationNotFound();
  if (!may("inviteMember", role)) {
    throw authRefusal("FORBIDDEN", "Insufficient role in the organization");
  }
  await limitInvitations({
    organizationId,
    inviterId: user.id,
    headers: headers ?? null,
    email: email.toLowerCase(),
  });
  const grant = grantAccess(organizationId, "better-auth-inviter");
  const invitation = await pendingInvitationOf(grant, email);
  if (!invitation) throw invitationNotFound();
  // Better Auth's rule for an owner's invitation, which only an owner sends.
  if (hasRole(invitation.role, OWNER_ROLE) && !may("manageOwners", role)) {
    throw authRefusal("FORBIDDEN", "Insufficient role in the organization");
  }
  const organization = await organizationSettings(grant);
  try {
    await sendInvitationEmail({
      to: invitation.email,
      invitationId: invitation.id,
      inviterName: user.name || user.email,
      organizationName: organization.name,
      role: invitation.role ?? DEFAULT_ROLE,
      locale: localeFor(user, headers),
    });
  } catch (error) {
    reportError("an invitation's email was not sent again", error);
    throw new AppError(
      "The invitation's email could not be sent: try again in a moment.",
      "SERVICE_UNAVAILABLE",
    );
  }
  const refreshed = await refreshInvitation(
    grant,
    invitation.id,
    personActor(user, session.session.impersonatedBy),
  );
  // Settled or cancelled while its email left.
  if (!refreshed) throw invitationNotFound();
  return refreshed;
}
