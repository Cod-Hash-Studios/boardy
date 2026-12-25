import { LIMITS } from "@app/types";
import { reservedMailDomain } from "@app/utils/mail-domains";
import type { createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { clientAddressOf } from "../../common/client-ip";
import { AppError } from "../../common/errors";
import { UnansweredError } from "../../common/outbound";
import { env } from "../../config/env";
import {
  checkIdToken,
  type IdTokenClients,
  type IdTokenIdentity,
  type IdTokenVendor,
} from "../../integrations/id-tokens";
import { linkIdentity } from "./anonymous-link";
import { recordSecurityEvent } from "./platform-events";
import { joinedName } from "./providers";
import { authRefusal } from "./refusal";
import type { HookSession } from "./request-events";
import { signInOptions } from "./sign-in-options";
import { limitAnonymousSignIns, limitCodeAttempts, limitCodesSent } from "./throttles";

/**
 * The `before` hook's rules for guests and posted ID tokens (decision 0021).
 * A guest may link, act in its own organizations and delete itself, but not sign in again, send a code or invite.
 * A posted token is checked here first, so an unreachable key set answers 503 rather than Better Auth's "bad token".
 */

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

const GUEST_PATHS = new Set([
  "/sign-in/anonymous",
  "/delete-anonymous-user",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
  "/link-social",
]);

const GUEST_ONLY = new Set([
  "/delete-anonymous-user",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
  "/link-social",
]);

function refusedToAGuest(path: string): boolean {
  return (
    path.startsWith("/sign-in/") ||
    path === "/email-otp/send-verification-otp" ||
    path === "/organization/invite-member" ||
    path === "/change-email" ||
    path === "/delete-user"
  );
}

const ADDRESS_FIELDS: Record<string, string> = {
  "/email-otp/send-verification-otp": "email",
  "/sign-in/email-otp": "email",
  "/email-otp/request-email-change": "newEmail",
  "/email-otp/change-email": "newEmail",
  "/change-email": "newEmail",
  "/organization/invite-member": "email",
};

/** Better Auth's guest domain, `.invalid`, in any case, with a subdomain or a trailing dot. */
export function isPlaceholderAddress(email: string): boolean {
  return reservedMailDomain(email) === "invalid";
}

export function tokenClients(vendor: IdTokenVendor): IdTokenClients | null {
  if (vendor === "apple") {
    return env.appleEnabled
      ? { audiences: env.APPLE_CLIENT_IDS, parties: env.APPLE_CLIENT_IDS }
      : null;
  }
  if (!env.googleIdTokenEnabled || !env.GOOGLE_CLIENT_ID) return null;
  const native = [env.GOOGLE_IOS_CLIENT_ID, env.GOOGLE_ANDROID_CLIENT_ID].filter(
    (id): id is string => Boolean(id),
  );
  return {
    // An iOS token names the iOS client; an Android one the web client.
    audiences: [
      env.GOOGLE_CLIENT_ID,
      ...(env.GOOGLE_IOS_CLIENT_ID ? [env.GOOGLE_IOS_CLIENT_ID] : []),
    ],
    parties: [env.GOOGLE_CLIENT_ID, ...native],
  };
}

interface PostedToken {
  vendor: IdTokenVendor;
  token: string;
  nonce: string | undefined;
  /** Apple gives the name on the first authorization only, beside the token. */
  name: string | undefined;
}

function postedName(user: unknown): string | undefined {
  const given = (user as { name?: { firstName?: unknown; lastName?: unknown } } | undefined)?.name;
  if (given === undefined) return undefined;
  const { firstName, lastName } = given ?? {};
  if (
    (firstName !== undefined && typeof firstName !== "string") ||
    (lastName !== undefined && typeof lastName !== "string")
  ) {
    throw authRefusal("VALIDATION_ERROR", "Invalid user.name");
  }
  const name = joinedName({ firstName, lastName });
  if (name.length > LIMITS.personName) {
    throw authRefusal("VALIDATION_ERROR", "Invalid user.name: too long");
  }
  return name.length > 0 ? name : undefined;
}

function postedToken(body: Record<string, unknown> | undefined): PostedToken | null {
  const posted = body?.idToken;
  if (posted === undefined) return null;
  const { token, nonce, accessToken, refreshToken, user } = (posted ?? {}) as Record<
    string,
    unknown
  >;
  if (typeof token !== "string" || token.length > LIMITS.idTokenBytes) {
    throw authRefusal("VALIDATION_ERROR", "Invalid idToken: a token of the provider's sheet");
  }
  if (nonce !== undefined && (typeof nonce !== "string" || nonce.length > LIMITS.nonceLength)) {
    throw authRefusal("VALIDATION_ERROR", "Invalid nonce");
  }
  // No token is kept, since nothing here acts for the person at Google or Apple.
  if (accessToken !== undefined || refreshToken !== undefined) {
    throw authRefusal("VALIDATION_ERROR", "Only the ID token is posted");
  }
  const vendor = body?.provider;
  if (vendor !== "google" && vendor !== "apple") return null;
  return {
    vendor,
    token,
    nonce: typeof nonce === "string" ? nonce : undefined,
    name: postedName(user),
  };
}

async function checkedIdentity(posted: PostedToken): Promise<IdTokenIdentity | null> {
  const clients = tokenClients(posted.vendor);
  // Not configured: Better Auth refuses it as any missing provider.
  if (!clients) return null;
  try {
    const check = await checkIdToken(
      posted.vendor,
      posted.token,
      posted.nonce,
      clients,
      signInOptions().keys[posted.vendor],
    );
    if (!check.valid) throw authRefusal("UNAUTHORIZED", "Invalid ID token");
    return check.identity;
  } catch (error) {
    if (error instanceof UnansweredError) {
      throw new AppError("The provider's keys could not be read: try again", "SERVICE_UNAVAILABLE");
    }
    throw error;
  }
}

const closed = () => authRefusal("NOT_FOUND", "Not Found");

/** Throws a refusal, answers the request itself, or returns `undefined` for Better Auth to run it. */
export async function guardGuest(ctx: HookContext, current: HookSession | null): Promise<unknown> {
  const body = ctx.body as Record<string, unknown> | undefined;
  const path = ctx.path;
  if (!ctx.request) return undefined;

  if (GUEST_PATHS.has(path) && !signInOptions().anonymous) throw closed();
  const guest =
    (current?.user as { isAnonymous?: boolean | null } | undefined)?.isAnonymous === true;
  if (GUEST_ONLY.has(path) && !guest) throw closed();
  if (guest && refusedToAGuest(path)) {
    throw authRefusal("FORBIDDEN", "Link this guest account, or delete it, first");
  }

  const field = ADDRESS_FIELDS[path];
  const address = field ? body?.[field] : undefined;
  if (typeof address === "string" && isPlaceholderAddress(address)) {
    throw authRefusal("VALIDATION_ERROR", `Invalid ${field}`);
  }

  // Apple and Google without their web clients accept only a posted token: no redirect flow.
  const redirectless =
    (body?.provider === "apple" && env.appleWeb === null) ||
    (body?.provider === "google" && !env.googleEnabled);
  if (path === "/sign-in/social" && redirectless && body?.idToken === undefined) {
    throw closed();
  }
  // A redirect would bring the session back through the app's scheme, which another app could claim.
  if (path === "/link-social" && body?.idToken === undefined) throw closed();

  if (path === "/sign-in/anonymous") await limitAnonymousSignIns(ctx.headers);
  if (path === "/email-otp/request-email-change" && typeof address === "string") {
    await limitCodesSent(address.toLowerCase());
  }
  if (path === "/email-otp/change-email" && typeof address === "string") {
    await limitCodeAttempts(address.toLowerCase());
  }

  if (path === "/sign-in/social" || path === "/link-social") {
    const posted = postedToken(body);
    const identity = posted ? await checkedIdentity(posted) : null;
    if (path === "/link-social" && current) {
      if (!posted || !identity) throw closed();
      // Apple never names the person in its token, only once on the sheet.
      const named = identity.name
        ? identity
        : { ...identity, ...(posted.name ? { name: posted.name } : {}) };
      await linkIdentity(current.user.id, posted.vendor, named, clientAddressOf(ctx.headers));
      return ctx.json({ url: "", status: true, redirect: false });
    }
  }

  if (path === "/delete-anonymous-user" && current) {
    // Better Auth's deletion runs the erasure hook (`./config.ts`), in one transaction.
    await ctx.context.internalAdapter.deleteUser(current.user.id);
    deleteSessionCookie(ctx);
    recordSecurityEvent("auth.account_deleted", {
      userId: current.user.id,
      clientAddress: clientAddressOf(ctx.headers),
      path,
    });
    return ctx.json({ success: true });
  }
  return undefined;
}
