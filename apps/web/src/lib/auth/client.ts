import { endSession } from "@app/data/session";
import { authFetch } from "@app/data/transport";
import type { DesktopRequest } from "@app/types/modules/auth/desktop";
import type { QueryClient } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/react";
import { resetAnalytics } from "@/lib/analytics/door";
import { notifyUnauthorized, suspendUnauthorized } from "@/lib/api/client";
import { forgetKeptPictures } from "@/lib/kept-pictures";
import { forgetKeptScreens } from "@/lib/kept-screens";
import { clearPushHere, forgetPush } from "@/lib/push/push";
import { forgetSession } from "@/lib/session-end";
import { AUTH_PLUGINS } from "./plugins";

/**
 * No `baseURL`: `/api/auth/*` is proxied from the web origin, so the session cookie is first-party.
 * Modules read Better Auth's data through TanStack Query hooks, so all server state lives in one cache.
 */
const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: AUTH_PLUGINS,
  fetchOptions: {
    customFetchImpl: authFetch,
    // The handler checks `getSession` before it signs anyone out.
    onError: ({ response }) => {
      if (response?.status === 401) notifyUnauthorized();
    },
  },
});

export interface AuthResult<T = unknown> {
  data: T | null;
  error: { code?: string; message?: string; status: number } | null;
}

// Namespaces only: Better Auth's inferred client type is not portable across projects (TS 6.0+).
export const signIn = authClient.signIn;
export const emailOtp = authClient.emailOtp;
export const organization = authClient.organization;
export const admin = authClient.admin;

/** The language alone. The name goes through `PATCH /api/v1/me`, and Better Auth's hook refuses it here. */
export async function updateUser(input: { locale: string }): Promise<AuthResult> {
  return authClient.updateUser(input);
}

export async function changeEmail(input: {
  newEmail: string;
  callbackURL: string;
}): Promise<AuthResult> {
  return authClient.changeEmail(input);
}

/** A one-time code for the desktop app, in the address the browser hands it to (docs/desktop.md). */
export async function authorizeDesktop(
  request: DesktopRequest,
): Promise<AuthResult<{ redirectTo: string }>> {
  return authClient.$fetch("/desktop/authorize", { method: "POST", body: request });
}

/** The account is deleted only when the emailed link is opened. */
export async function requestAccountDeletion(callbackURL: string): Promise<AuthResult> {
  return authClient.deleteUser({ callbackURL });
}

/**
 * Only a browser request can receive the renewed cookie. A fully prefetched page sends none,
 * so without this a person who only reads would be signed out when the first cookie expires.
 */
export async function renewSession(): Promise<void> {
  await currentSession();
}

/** Never throws. */
export function currentSession(): Promise<AuthResult> {
  return authClient.getSession({ fetchOptions: { throw: false } });
}

/** Wipes every user-scoped client cache, so the next user on this browser never sees the previous one's data. */
export async function clearClientState(queryClient: QueryClient): Promise<void> {
  const { resetStores } = await import("@/stores/lifetime");
  await endSession(queryClient, async () => {
    resetStores("session");
    // What modules keep in memory beside the stores (a board's undo stacks): no step outlives its person.
    forgetSession();
    resetAnalytics();
    // The screens this browser drew and their pages, kept across visits: none outlives its person.
    await Promise.all([forgetKeptPictures(), forgetKeptScreens()]);
    await clearPushHere().catch(() => undefined);
  });
}

/**
 * The unauthorized handler is suspended first: the refetching header queries would 401 and race
 * the caller's navigation. Push is turned off while the session still holds, so a shared browser
 * never gets the previous person's pushes. A failure leaves the rest as it was, since the cookie
 * is still valid. A 401 is no failure: there was no session left.
 */
export async function signOut(queryClient: QueryClient): Promise<AuthResult> {
  const resume = suspendUnauthorized();
  await forgetPush();
  const result = await authClient.signOut();
  if (result.error && result.error.status !== 401) {
    resume();
    return result;
  }
  await clearClientState(queryClient);
  return { data: result.data, error: null };
}
