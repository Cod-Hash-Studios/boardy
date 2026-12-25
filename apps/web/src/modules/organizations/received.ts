/** Better Auth lists an expired invitation as pending until the cleanup marks it. Shared by the browser and the server's prefetch. */
export function stillPending<T extends { status: string; expiresAt: Date | string }>(
  invitations: T[],
  now = Date.now(),
): T[] {
  return invitations.filter(
    (invitation) =>
      invitation.status === "pending" && new Date(invitation.expiresAt).getTime() > now,
  );
}

/** Whether an invitation ran out: marked so by the cleanup, or still pending past its date. */
export function lapsed(invitation: { status: string; expiresAt: Date | string }, now = Date.now()) {
  return (
    invitation.status === "expired" ||
    (invitation.status === "pending" && new Date(invitation.expiresAt).getTime() <= now)
  );
}

/**
 * The invitations a member follows: each waiting one, then the last that ran out for an address no
 * member holds and nothing waits for, so an invitation that lapsed unseen is sent again from there.
 * A share's invitation is no member's (decision 0027).
 */
export function invitationsToFollow<
  T extends { email: string; role: string | null; status: string; expiresAt: Date | string },
>(
  invitations: readonly T[],
  memberEmails: readonly string[],
  guestRole: string,
  now = Date.now(),
): (T & { lapsed: boolean })[] {
  const own = invitations.filter((invitation) => invitation.role !== guestRole);
  const waiting = own.filter(
    (invitation) => invitation.status === "pending" && !lapsed(invitation, now),
  );
  const held = new Set(
    [...memberEmails, ...waiting.map((invitation) => invitation.email)].map((email) =>
      email.toLowerCase(),
    ),
  );
  const ranOut = new Map<string, T>();
  for (const invitation of own) {
    const email = invitation.email.toLowerCase();
    if (!lapsed(invitation, now) || held.has(email)) continue;
    const kept = ranOut.get(email);
    if (!kept || new Date(kept.expiresAt) < new Date(invitation.expiresAt))
      ranOut.set(email, invitation);
  }
  return [
    ...waiting.map((invitation) => ({ ...invitation, lapsed: false })),
    ...[...ranOut.values()].map((invitation) => ({ ...invitation, lapsed: true })),
  ];
}
