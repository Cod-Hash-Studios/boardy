/**
 * Every Better Auth endpoint is either open for a named caller or closed. Each open one is a way in.
 * `endpoints.test.ts` fails when an upgrade adds an endpoint in neither list.
 * To open one, move it to `OPEN_AUTH_PATHS` with its screen and its test.
 */

/** Answered 404. */
export const DISABLED_AUTH_PATHS = [
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  // Open, anyone could have a verification email sent to a person who never asked.
  "/send-verification-email",
  // No passwords: sign-in is by code or by Google.
  "/sign-in/email",
  "/sign-up/email",
  "/request-password-reset",
  "/reset-password",
  // `/reset-password/:token` too, in `CLOSED_BY_HOOK`.
  "/change-password",
  "/verify-password",
  // Nothing here acts at Google for a person, so their tokens go to no one.
  "/get-access-token",
  "/refresh-token",
  "/account-info",
  "/unlink-account",
  "/list-accounts",
  // A native sign-in never returns its session through a redirect to the app's scheme.
  "/expo-authorization-proxy",
  // No screen manages sessions.
  "/list-sessions",
  "/update-session",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  // The admin plugin beyond what the users page and the operator tools use.
  "/admin/update-user",
  "/admin/create-user",
  "/admin/set-user-password",
  "/admin/get-user",
  "/admin/list-user-sessions",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/has-permission",
  // No screen makes these lookups. Some would answer 403 for another organization where the rest say 404.
  "/organization/check-slug",
  "/organization/get-organization",
  "/organization/get-active-member",
  "/organization/get-active-member-role",
  "/organization/list-members",
  "/organization/list-invitations",
  "/organization/has-permission",
  // The name changes through `PATCH /api/v1/organization`, against its revision.
  "/organization/update",
  // The API's own liveness answer is `/health/live`.
  "/ok",
];

/**
 * The organization endpoints a `guest` may call in an organization they are a guest of (decision 0027):
 * the switcher's, the invitation's, leaving, and making one of their own. Every other answers them 404,
 * so a guest never reads the members, the invitations or the settings.
 */
export const GUEST_ORGANIZATION_PATHS = new Set([
  "/organization/create",
  "/organization/list",
  "/organization/set-active",
  "/organization/leave",
  "/organization/get-invitation",
  "/organization/list-user-invitations",
  "/organization/accept-invitation",
  "/organization/reject-invitation",
]);

/** Closed by the `before` hook: `disabledPaths` never matches a path with a parameter. */
export const CLOSED_BY_HOOK = ["/reset-password/:token"];

export const OPEN_AUTH_PATHS: Record<string, string> = {
  "/get-session": "every page: the session the browser holds (ProtectedZone, the server's guard)",
  "/sign-out": "the user menu: signing out",
  "/email-otp/send-verification-otp":
    "sign-in: the code sent by email, of type sign-in alone (the `before` hook refuses the others)",
  "/sign-in/email-otp": "sign-in: the code typed",
  "/sign-in/social":
    "sign-in: the web's Google button, and the native app's Apple and Google sheets, by their ID token (decision 0021)",
  "/sign-in/anonymous":
    "the native app's \"continue without an account\": a guest's account, while the switch is on (`./sign-in-options.ts`)",
  "/delete-anonymous-user":
    "the native app's guest account screen: deleting it, a guest's alone (answered by the `before` hook, `./guest.ts`)",
  "/email-otp/request-email-change":
    "the native app's guest link: the code sent to the address it proves, a guest's alone (the web changes an address through `/change-email`)",
  "/email-otp/change-email": "the native app's guest link: the code typed, a guest's alone",
  "/link-social":
    "the native app's guest link by Apple's or Google's ID token, a guest's alone, answered by the `before` hook (`./guest.ts`)",
  "/callback/:id": "sign-in: the redirect back from Google, Apple or GitHub on the web",
  "/error": "sign-in: where Better Auth sends an OAuth callback it cannot tie to a sign-in",
  "/desktop/authorize":
    "the page the desktop app sends its person to: agreeing to open a session there (`./desktop-sign-in.ts`)",
  "/desktop/token": "the desktop app: exchanging the code its browser handed it, for a session",
  "/update-user":
    "the person's language alone, which no screen offers while the product speaks one (the `before` hook refuses a name, which `PATCH /api/v1/me` changes)",
  "/change-email": "the account: changing the address",
  "/verify-email": "the account: the two links an address change mails",
  "/delete-user": "the account: asking for its deletion",
  "/delete-user/callback": "the account: the deletion link mailed",
  "/organization/create": "the organization page: another organization",
  "/organization/list": "the organization switcher",
  "/organization/set-active": "the organization switcher",
  "/organization/get-full-organization": "the organization's settings, members and invitations",
  "/organization/invite-member":
    "the organization's members: inviting, and sending an invitation again (`resend`, answered by the `before` hook, `./invitation-resend.ts`)",
  "/organization/cancel-invitation": "the organization's members: cancelling an invitation",
  "/organization/update-member-role": "the organization's members: changing a role",
  "/organization/remove-member": "the organization's members: removing someone",
  "/organization/leave": "the organization's members: leaving it",
  "/organization/get-invitation": "the invitation page",
  "/organization/list-user-invitations":
    "the dashboard: the invitations addressed to the caller's own address (Better Auth refuses another's)",
  "/organization/accept-invitation": "the invitation page and the dashboard: accepting",
  "/organization/reject-invitation": "the invitation page and the dashboard: declining",
  "/organization/delete":
    "the organization page: deleting it, an owner's (answered by the `before` hook, `./organization-deletion.ts`)",
  "/admin/list-users": "the admin users page",
  "/admin/ban-user": "the admin users page: suspending",
  "/admin/unban-user": "the admin users page: lifting a suspension",
  "/admin/set-role": "the admin users page: making or unmaking an admin",
  "/admin/remove-user": "an operator's own tools: removing an account (no screen)",
  "/admin/impersonate-user": "an operator's own tools: acting as someone (no screen)",
  "/admin/stop-impersonating": "an operator's own tools: ending an impersonation (no screen)",
};
