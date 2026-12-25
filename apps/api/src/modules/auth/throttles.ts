import { LIMITS } from "@app/types";
import { HOUR, MINUTE, secondsOf } from "@app/utils/time";
import { addressBudgetKey, clientAddressOf } from "../../common/client-ip";
import { throttledHeaders } from "../../common/errors";
import { mac, signingSecret } from "../../common/signatures";
import { heldMembershipCount } from "../organizations";
import { consumeThrottle, type ThrottleRule } from "../rate-limit";
import { authRefusal } from "./refusal";

/**
 * The limits on `/api/auth/*`, counted in Postgres so every replica shares them.
 * Every window stays under a day, because the cleanup deletes older counters.
 */

const NEARLY_A_DAY = 23 * HOUR;

async function spend(key: string, rule: ThrottleRule, message: string): Promise<void> {
  const budget = await consumeThrottle(key, rule);
  if (!budget.allowed) {
    throw authRefusal("RATE_LIMITED", message, throttledHeaders(budget.throttled));
  }
}

/**
 * Paths where a caller can guess a code, token or credential. Sign-out guesses nothing,
 * so it keeps the session budget: on the credential one, an office would share ten sign-outs a minute.
 */
const CREDENTIAL_PATHS =
  /^\/(sign-in|sign-up|email-otp|verify-email|reset-password|forget-password|change-email|change-password|delete-user|two-factor|callback|link-social|desktop)/;
const CREDENTIAL_LIMIT = 10;

// Sized for page loads, which read the session and the active organization.
const SESSION_LIMIT = 120;

/**
 * Per path and per minute: one budget across all auth paths would throttle a page load.
 * A signed-in account spends its own budget, so an office address is not shared.
 * Credential paths always spend the address's, since a session makes guessing no cheaper.
 * `"unknown"` is a shared bucket on purpose, so a lost address degrades the ceiling rather than removing it.
 */
export async function limitAuthRequest(
  path: string,
  headers: Headers | undefined,
  userId: string | null,
): Promise<void> {
  const credential = CREDENTIAL_PATHS.test(path);
  if (userId && !credential) {
    await spend(
      `auth-user:${userId}:${path}`,
      { policy: "auth-session", limit: SESSION_LIMIT, windowSeconds: secondsOf(MINUTE) },
      "Too many requests",
    );
    return;
  }
  const address = addressBudgetKey(clientAddressOf(headers));
  await spend(
    `auth-ip:${address}:${path}`,
    credential
      ? { policy: "auth-credential", limit: CREDENTIAL_LIMIT, windowSeconds: secondsOf(MINUTE) }
      : { policy: "auth-session", limit: SESSION_LIMIT, windowSeconds: secondsOf(MINUTE) },
    "Too many requests",
  );
}

/**
 * An HMAC, never the address, which would outlive the account's deletion in the counter.
 * Not a bare hash either, which anyone holding the address could match.
 */
export function mailboxBudgetKey(email: string): string {
  return mac(signingSecret(), `mailbox-budget:${email}`).toString("hex");
}

/** The daily ceiling bounds the mail an attacker can direct at a victim. */
export async function limitCodesSent(email: string): Promise<void> {
  const message = "Too many codes requested for this email";
  const mailbox = mailboxBudgetKey(email);
  await spend(
    `otp-send:${mailbox}`,
    { policy: "codes-sent", limit: 5, windowSeconds: secondsOf(15 * MINUTE) },
    message,
  );
  await spend(
    `otp-send-day:${mailbox}`,
    { policy: "codes-sent-daily", limit: 20, windowSeconds: secondsOf(NEARLY_A_DAY) },
    message,
  );
}

/**
 * Better Auth's per-code count restarts with each new code, so this caps guesses per address.
 * The trade-off: an attacker can lock the owner out of code sign-in for as long.
 */
export async function limitCodeAttempts(email: string): Promise<void> {
  const message = "Too many sign-in attempts for this email";
  const mailbox = mailboxBudgetKey(email);
  await spend(
    `otp-verify:${mailbox}`,
    { policy: "code-attempts", limit: 10, windowSeconds: secondsOf(HOUR) },
    message,
  );
  await spend(
    `otp-verify-day:${mailbox}`,
    { policy: "code-attempts-daily", limit: 30, windowSeconds: secondsOf(NEARLY_A_DAY) },
    message,
  );
}

/**
 * Sized so a team typing its colleagues' addresses one by one never meets them:
 * 50 an hour per organization, 100 a day per inviter, 300 a day per client address
 * (an office's NAT), 10 a day per mailbox (an agency's person joins several organizations).
 */
const INVITATIONS = {
  organizationHour: 50,
  inviterDay: 100,
  addressDay: 300,
  mailboxDay: 10,
} as const;

interface InvitationSent {
  organizationId: string;
  inviterId: string;
  /** Null for an in-process call, which has no client to charge. */
  headers: Headers | null;
  /** As Better Auth stores it, lowercased; null when it is no string, which Better Auth refuses. */
  email: string | null;
}

/**
 * The organization and the account are minted by anyone holding a mailbox, so neither bounds
 * the mail alone: the address costs more to rotate, and the mailbox bounds what one person
 * receives whoever invites. The sender's budgets are spent first, so filling a victim's mailbox
 * budget costs the sender theirs on the way.
 */
export async function limitInvitations(sent: InvitationSent): Promise<void> {
  await spend(
    `invite-inviter-day:${sent.inviterId}`,
    {
      policy: "invitations-inviter-daily",
      limit: INVITATIONS.inviterDay,
      windowSeconds: secondsOf(NEARLY_A_DAY),
    },
    "Too many invitations from this account today: try again tomorrow",
  );
  if (sent.headers) {
    await spend(
      `invite-address-day:${addressBudgetKey(clientAddressOf(sent.headers))}`,
      {
        policy: "invitations-address-daily",
        limit: INVITATIONS.addressDay,
        windowSeconds: secondsOf(NEARLY_A_DAY),
      },
      "Too many invitations from this address today: try again tomorrow",
    );
  }
  await spend(
    `invite:${sent.organizationId}`,
    { policy: "invitations", limit: INVITATIONS.organizationHour, windowSeconds: secondsOf(HOUR) },
    "Too many invitations for this organization",
  );
  if (sent.email !== null) {
    await spend(
      `invite-mailbox-day:${mailboxBudgetKey(sent.email)}`,
      {
        policy: "invitations-mailbox-daily",
        limit: INVITATIONS.mailboxDay,
        windowSeconds: secondsOf(NEARLY_A_DAY),
      },
      "Too many invitations to this address today: try again tomorrow",
    );
  }
}

/**
 * Better Auth's `organizationLimit` asks `reachedOrganizationLimit`: the organizations held now, a guest's
 * memberships uncounted (decision 0027). A deletion lowers it at once, so a day's creations are capped at that many too.
 */
const ORGANIZATIONS_HELD = 10;
/** Made in a day: a person starts one or two, a script making accounts by the hundred is slowed. */
const ORGANIZATIONS_CREATED_DAY = 3;

export async function reachedOrganizationLimit(userId: string): Promise<boolean> {
  return (await heldMembershipCount(userId)) >= ORGANIZATIONS_HELD;
}

export async function limitOrganizationsCreated(userId: string): Promise<void> {
  await spend(
    `organization-create-day:${userId}`,
    {
      policy: "organizations-created-daily",
      limit: ORGANIZATIONS_CREATED_DAY,
      windowSeconds: secondsOf(NEARLY_A_DAY),
    },
    "Too many organizations created today: try again tomorrow",
  );
}

/** Against a script filling the tables. Set high, since a carrier's NAT puts many phones behind one address. */
export async function limitAnonymousSignIns(headers: Headers | undefined): Promise<void> {
  await spend(
    `anonymous-day:${addressBudgetKey(clientAddressOf(headers))}`,
    {
      policy: "anonymous-accounts-daily",
      limit: LIMITS.anonymousAccountsPerAddressDay,
      windowSeconds: secondsOf(NEARLY_A_DAY),
    },
    "Too many guest accounts from this address today: try again later",
  );
}
