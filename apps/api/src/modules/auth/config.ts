import { LIMITS } from "@app/types";
import { DEFAULT_ROLE, OWNER_ROLE } from "@app/types/modules/auth/enums";
import { describeError } from "@app/utils/describe-error";
import { DAY, HOUR, MINUTE, secondsOf } from "@app/utils/time";
import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { anonymous, emailOTP, organization } from "better-auth/plugins";
import { clientAddressOf } from "../../common/client-ip";
import { AppError } from "../../common/errors";
import { log } from "../../common/logger";
import { reportError } from "../../common/observability";
import { env } from "../../config/env";
import { db } from "../../db/client";
import { BETTER_AUTH_MODELS } from "../../db/schema/auth";
import { grantAccess, withTransaction } from "../../db/tenant";
import {
  forgetDevicesOf,
  forgetDevicesOfSessions,
  sendAccountDeletedEmail,
  sendChangeEmailConfirmation,
  sendDeleteAccountEmail,
  sendInvitationEmail,
  sendOtpEmail,
  sendVerifyNewEmail,
} from "../notifications";
import {
  deleteUnsentInvitation,
  initialOrganizationId,
  restoreReplacedInvitations,
} from "../organizations";
import { linkAddress } from "./anonymous-link";
import { deletionLink } from "./app-links";
import { auditedOrganizationHooks } from "./audit-hook";
import { trackBackgroundTask } from "./background";
import { desktopSignIn } from "./desktop-sign-in";
import { localeFor } from "./email-locale";
import { DISABLED_AUTH_PATHS } from "./endpoints";
import { eraseAccount, grantedRole, refuseIfSoleOwner } from "./erasure";
import { tokenClients } from "./guest";
import { invitationAcceptedHook } from "./invitation-accepted";
import { organizationAccess } from "./organization-roles";
import { promoteConfiguredAdmin } from "./platform-admins";
import { recordSecurityEvent } from "./platform-events";
import { idTokenSignIn } from "./providers";
import { deleteOtherSessions, setLastOrganization, storedLocaleOf } from "./queries";
import { replacedInvitations } from "./replaced-invitations";
import { createAfterHook, type ReadSession, replacedSessionPlugin } from "./request-events";
import { adminPlugin, createBeforeHook } from "./request-guard";
import { isReviewAddress } from "./review-account";
import { reachedOrganizationLimit } from "./throttles";

/**
 * The Better Auth configuration. The app imports it through `./instance`, which
 * the API tests replace with a stand-in, so tests that need the real one load this file.
 */

/** Google, Apple and GitHub (decision 0021). Each is on only while its client ids are set. */
const providers = idTokenSignIn({
  google: {
    web: env.googleEnabled
      ? {
          clientId: env.GOOGLE_CLIENT_ID as string,
          clientSecret: env.GOOGLE_CLIENT_SECRET as string,
        }
      : null,
    native: tokenClients("google"),
  },
  apple: { web: env.appleWeb, native: tokenClients("apple") },
  github: env.githubEnabled
    ? {
        clientId: env.GITHUB_CLIENT_ID as string,
        clientSecret: env.GITHUB_CLIENT_SECRET as string,
      }
    : null,
});

/**
 * Reads the session without the rolling refresh. A hook cannot send a renewed
 * cookie back, so a refresh here would leave the browser's cookie to expire while its row lives on.
 */
const readSession: ReadSession = (headers) =>
  auth.api.getSession({ headers, query: { disableRefresh: true } });

// Built outside `betterAuth()`: inside, their reference to `auth` would make TypeScript type it `any`.
const beforeHook = createBeforeHook(readSession);
const afterHook = createAfterHook(readSession);

async function rememberLastOrganization(session: {
  userId: string;
  activeOrganizationId?: string | null;
  impersonatedBy?: string | null;
}): Promise<void> {
  if (session.activeOrganizationId && !session.impersonatedBy)
    await setLastOrganization(session.userId, session.activeOrganizationId);
}

/** The endpoints that delete an account. Better Auth deletes its sessions and sign-in methods before `databaseHooks.user.delete` runs. */
const ACCOUNT_DELETION_PATHS = new Set([
  "/delete-user",
  "/delete-user/callback",
  "/admin/remove-user",
  // A guest's own, answered by the `before` hook (`./guest.ts`).
  "/delete-anonymous-user",
]);

/**
 * Answers `false` on an account deletion, which skips Better Auth's own delete.
 * The rows then cascade from the account inside the erasure's transaction, so a refusal rolls back whole.
 */
function keptForAccountDeletion(ctx: { path?: string } | null): boolean | undefined {
  return ctx?.path !== undefined && ACCOUNT_DELETION_PATHS.has(ctx.path) ? false : undefined;
}

/**
 * The paths whose session deletion also ends the device: sign-out and the revocations, closed ones included.
 * Any other deletion, such as an expiry, only unlinks the device (`ON DELETE SET NULL`).
 */
const DEVICE_ENDING_PATHS = new Set([
  "/sign-out",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
]);

/**
 * Runs before the session delete, which would otherwise null the device's session first.
 * If the delete then fails, the client uploads its device again on its next start.
 */
async function endDeviceOf(session: { id: string }, ctx: { path?: string } | null): Promise<void> {
  if (ctx?.path !== undefined && DEVICE_ENDING_PATHS.has(ctx.path))
    await forgetDevicesOfSessions([session.id]);
}

/**
 * Ends every device of a banned account, or of one an email-OTP sign-in just proved.
 * On that proof Better Auth revokes all the account's sessions, whose devices would otherwise outlive them.
 */
async function endDevicesOfAccount(
  account: { id: string; banned?: boolean | null },
  ctx: { path?: string } | null,
): Promise<void> {
  if (account.banned === true || ctx?.path === "/sign-in/email-otp")
    await forgetDevicesOf(account.id);
}

/**
 * The Expo plugin reads `expo-origin` as the origin of a request that has no `Origin`.
 * A browser cannot abuse it: it always sends `Origin` on a `POST`, and a custom header needs a preflight no route answers (decision 0014).
 *
 * Its `after` hooks are dropped. They copy the session cookie into a redirect to the native scheme, which another app claiming the scheme could read.
 */
const expoServer = { ...expo(), hooks: {} };

export const auth = betterAuth({
  appName: env.appName,
  // The web app's URL, since the web proxies the API: cookies stay first-party (decision 0014).
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: [
    ...env.appOrigins,
    ...(env.MOBILE_APP_SCHEME ? [`${env.MOBILE_APP_SCHEME}://`] : []),
  ],
  secret: env.BETTER_AUTH_SECRET,
  // A rotation: the first secret signs and encrypts, the others only decrypt older data.
  ...(env.betterAuthSecrets ? { secrets: env.betterAuthSecrets } : {}),
  // No `transaction` option, so an email sent from a callback never holds a connection open.
  database: drizzleAdapter(db, { provider: "pg", schema: BETTER_AUTH_MODELS }),

  disabledPaths: DISABLED_AUTH_PATHS,

  // Better Auth does not cap a session's total age: `./standing.ts` enforces `LIMITS.sessionMaxDays`.
  // The cookie cache stays off. With it, a revoked session keeps working and the active organization is read stale.
  session: {
    expiresIn: secondsOf(LIMITS.sessionDays * DAY),
    updateAge: secondsOf(DAY),
    freshAge: secondsOf(DAY),
    cookieCache: { enabled: false },
  },

  // Off: Better Auth's limiter keys on `ip|path` only. `./throttles.ts` holds budgets per account and per mailbox.
  rateLimit: { enabled: false },

  user: {
    additionalFields: {
      // No `defaultValue`: the create hook must tell a chosen locale from none, then resolves it from the request.
      locale: {
        type: "string",
        required: false,
        input: true,
      },
    },
    changeEmail: {
      enabled: true,
      // The current address confirms first, then the new one gets a verification link.
      async sendChangeEmailConfirmation({ user, newEmail, url }, request) {
        await sendChangeEmailConfirmation({
          to: user.email,
          newEmail,
          url,
          locale: localeFor(user, request?.headers),
        });
      },
    },
    // Confirmed by an emailed link, so a stolen session alone cannot delete the account.
    deleteUser: {
      enabled: true,
      deleteTokenExpiresIn: secondsOf(LIMITS.accountDeletionHours * HOUR),
      async sendDeleteAccountVerification({ user, url, token }, request) {
        // No one receives mail at the review account's address (`./review-account.ts`).
        if (isReviewAddress(user.email)) return;
        const locale = localeFor(user, request?.headers);
        const link = deletionLink(url, token, locale, request?.headers);
        await sendDeleteAccountEmail({
          to: user.email,
          url: link,
          locale,
          onThePhone: link !== url,
        });
      },
      // An early refusal only. The deletion itself runs in `databaseHooks.user.delete.before`.
      async beforeDelete(user) {
        await refuseIfSoleOwner(user.id);
      },

      async afterDelete(user, request) {
        await sendAccountDeletedEmail({
          to: user.email,
          locale: localeFor(user, request?.headers),
        });
        recordSecurityEvent("auth.account_deleted", {
          userId: user.id,
          clientAddress: clientAddressOf(request?.headers),
        });
      },
    },
  },

  // A leaked `account` table then grants no access to anyone's Google account.
  account: { encryptOAuthTokens: true },

  emailVerification: {
    async sendVerificationEmail({ user, url }, request) {
      await sendVerifyNewEmail({ to: user.email, url, locale: localeFor(user, request?.headers) });
    },
    /**
     * Runs only at the end of an address change, since no other verification link is sent.
     * Every other session ends, so one held by someone else does not outlive the old address.
     */
    async afterEmailVerification(user, request) {
      const current = request ? await readSession(request.headers) : null;
      await deleteOtherSessions(user.id, current?.session.id ?? null);
      await forgetDevicesOf(user.id, current?.session.id ?? null);
      // The last link of `/change-email`, or a guest's code (`/email-otp/change-email`).
      const path = request
        ? new URL(request.url).pathname.replace(/^\/api\/auth/, "")
        : "/verify-email";
      recordSecurityEvent("auth.email_changed", {
        userId: user.id,
        clientAddress: clientAddressOf(request?.headers),
        path,
      });
    },
  },

  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) => {
          // The role needs a proven address: an unverified Google claim to an operator address must not make an admin.
          const role = grantedRole(user.email, user.emailVerified === true);
          const locale = localeFor(user, ctx?.headers);
          return { data: { ...user, role, locale } };
        },
      },
      /**
       * A guest's link by a code. `linkAddress()` writes it under the account's lock,
       * so a concurrent link by token cannot also land.
       */
      update: {
        before: async (data, ctx) => {
          const guest = ctx?.context.session?.user as
            | { id: string; isAnonymous?: boolean }
            | undefined;
          if (ctx?.path !== "/email-otp/change-email" || !guest?.isAnonymous) return;
          if (typeof data.email !== "string") return;
          return { data: { ...data, ...(await linkAddress(guest.id, data.email)) } };
        },
        after: async (account, ctx) => endDevicesOfAccount(account, ctx),
      },
      /**
       * The one hook every account-deletion path reaches, so the whole deletion lives here.
       * It deletes the row itself in the erasure's transaction and answers `false`.
       * Better Auth's own later delete would otherwise leave the erasure committed if it failed.
       */
      delete: {
        before: async (user, ctx) => {
          // The actor is the person, or the operator on `/admin/remove-user`.
          const actor = ctx?.context.session?.user;
          await eraseAccount(user, actor ? { id: actor.id } : null);
          return false;
        },
      },
    },
    session: {
      delete: {
        before: async (session, ctx) => {
          const kept = keptForAccountDeletion(ctx);
          if (kept === false) return false;
          await endDeviceOf(session, ctx);
          return undefined;
        },
      },
      create: {
        /**
         * The organization used last, or the first one held; none for a person who holds none, whom the
         * onboarding or AUTH-14's page takes (decision 0027).
         */
        before: async (session) => {
          const activeOrganizationId =
            (session as { activeOrganizationId?: string | null }).activeOrganizationId ??
            (await initialOrganizationId(session.userId));
          return { data: { ...session, activeOrganizationId } };
        },
        // An address `ADMIN_EMAILS` named after its account was made: an admin from this sign-in on.
        after: async (session) => promoteConfiguredAdmin(session.userId),
      },
      // The switcher's `set-active` alone, never an operator's: where the next sign-in lands (AUTH-11).
      update: {
        after: async (session, ctx) => {
          if (ctx?.path === "/organization/set-active") await rememberLastOrganization(session);
        },
      },
    },
    account: {
      delete: { before: async (_account, ctx) => keptForAccountDeletion(ctx) },
    },
  },

  /**
   * Rethrows so Hono's `onError` answers. Otherwise better-call prints the error with its bound
   * query parameters and answers an empty 500.
   */
  onAPIError: { throw: true },

  /**
   * Routed into our logger. Left alone it prints a failed query with its bound parameters,
   * which for the session lookup is the bearer token. The extra arguments are dropped for the same reason.
   * A failed background email reaches the error tracker only through this logger.
   */
  logger: {
    level: env.LOG_LEVEL === "debug" ? "debug" : "warn",
    log: (level, message, ...args) => {
      const error = args.find((arg) => arg instanceof Error);
      if (level === "error") {
        reportError(
          "the account library reported an error",
          error ? new Error(message, { cause: error }) : new Error(message),
        );
        return;
      }
      const fields = describeError(
        error ? new Error(message, { cause: error }) : new Error(message),
      );
      (level === "warn" ? log.warn : log.debug)("the account library reported", {
        detail: fields.error,
        ...(error ? { cause: fields.cause, causeCode: fields.causeCode } : {}),
      });
    },
  },

  hooks: { before: beforeHook, after: afterHook },

  advanced: {
    // UUIDs, so a foreign key to `user.id` has the same type as every other key.
    database: { generateId: "uuid" },
    useSecureCookies: env.isProduction,
    // Not `better-auth`, so another Better Auth app on the parent domain cannot shadow this cookie.
    cookiePrefix: env.sessionCookiePrefix,
    defaultCookieAttributes: {
      sameSite: "lax",
      httpOnly: true,
    },
    /**
     * Emails run after the answer. An answer that waited for the mail provider would reveal,
     * by its timing, which addresses hold an account. The API's stop waits for them (`./background.ts`).
     */
    backgroundTasks: { handler: trackBackgroundTask },
  },

  plugins: [
    emailOTP({
      otpLength: LIMITS.signInCodeDigits,
      expiresIn: secondsOf(LIMITS.signInCodeMinutes * MINUTE),
      allowedAttempts: LIMITS.signInCodeAttempts,
      // Not `hashed`: an unsalted SHA-256 of six digits is reversed in seconds.
      storeOTP: "encrypted",
      // Open to guests only (`./guest.ts`).
      changeEmail: { enabled: true },
      ...(env.AUTH_TEST_OTP ? { generateOTP: () => env.AUTH_TEST_OTP as string } : {}),
      async sendVerificationOTP({ email, otp, type }, ctx) {
        // No one receives mail at the review account's address (`./review-account.ts`).
        if (isReviewAddress(email)) return;
        // Read here, after the answer, so its timing does not reveal whether the address has an account.
        const locale = await storedLocaleOf(email).catch((error: unknown) => {
          reportError("a sign-in code's language was not read", error, { path: ctx?.path });
          return null;
        });
        await sendOtpEmail({ email, otp, type, locale: localeFor({ locale }, ctx?.headers) }).catch(
          (error: unknown) => {
            reportError("a sign-in code was not sent", error, { path: ctx?.path });
          },
        );
      },
    }),
    organization({
      creatorRole: OWNER_ROLE,
      ...organizationAccess,
      // Absent would mean unlimited. A bound, not a security boundary: a day's creations have theirs (`./throttles.ts`).
      // Ten held, a guest's memberships uncounted (decision 0027).
      organizationLimit: (person) => reachedOrganizationLimit(person.id),
      invitationExpiresIn: secondsOf(LIMITS.invitationHours * HOUR),
      cancelPendingInvitationsOnReInvite: true,
      // Better Auth skips this check for UUID ids unless asked. Without it, an unverified Google claim to the address could join.
      requireEmailVerificationOnInvitation: true,
      organizationHooks: {
        ...auditedOrganizationHooks,
        // A share waiting on the address opens with its invitation, wherever it is accepted (decision 0027).
        async afterAcceptInvitation(accepted) {
          await auditedOrganizationHooks.afterAcceptInvitation(accepted);
          await invitationAcceptedHook.get()({
            organizationId: accepted.member.organizationId,
            memberId: accepted.member.id,
            email: accepted.invitation.email,
          });
        },
        /**
         * Unlike other emails, sent inside the request, so the inviter learns when the provider refuses it.
         * Its timing reveals nothing, since it is sent whether the address has an account or not.
         * On failure the invitation is deleted, the ones it replaced are restored, and the answer is a 503.
         */
        async afterCreateInvitation(created) {
          const { invitation, inviter, organization: org } = created;
          try {
            await sendInvitationEmail({
              to: invitation.email,
              invitationId: invitation.id,
              inviterName: inviter.name || inviter.email,
              organizationName: org.name,
              role: invitation.role ?? DEFAULT_ROLE,
              locale: localeFor(inviter),
            });
          } catch (error) {
            reportError("an invitation's email was not sent", error);
            const grant = grantAccess(org.id, "better-auth-inviter");
            // One transaction, so the address never ends with no invitation.
            await withTransaction(async (tx) => {
              await deleteUnsentInvitation(grant, invitation.id, tx);
              await restoreReplacedInvitations(grant, replacedInvitations(), tx);
            });
            throw new AppError(
              "The invitation's email could not be sent: invite again in a moment.",
              "SERVICE_UNAVAILABLE",
            );
          }
          await auditedOrganizationHooks.afterCreateInvitation(created);
        },
      },
    }),
    adminPlugin,
    expoServer,
    // Always mounted, so its column exists. When guests are off, the `before` hook closes its paths.
    // A link keeps the guest's account, so the plugin must delete none.
    anonymous({ disableDeleteAnonymousUser: true }),
    providers,
    desktopSignIn,
    // Last, so its hook runs after every other plugin's.
    replacedSessionPlugin(readSession),
  ],
});

export type Auth = typeof auth;
