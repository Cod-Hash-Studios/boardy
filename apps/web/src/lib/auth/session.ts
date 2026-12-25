import "server-only";
import type { LandingDTO } from "@app/types/modules/access/dto";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { isPlatformAdmin } from "@app/utils/roles";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ApiUnavailableError, fetchApi, forwardedHeaders } from "@/lib/api/server";
import { PATHNAME_HEADER } from "@/lib/request-headers";

/**
 * The user profile, or `null` without a valid session. An API outage throws, so the error boundary
 * offers a retry instead of sending every signed-in user to the login page.
 * `React.cache` lets the layouts share one round trip: the timeout's signal bypasses Next's fetch memoization.
 */
export const getServerSession = cache(async (): Promise<UserProfileDTO | null> => {
  const requestHeaders = await forwardedHeaders();
  if (!requestHeaders) return null;

  const answer = await fetchApi("GET /api/v1/me", requestHeaders);
  if (answer.ok) return answer.body.data;
  if (answer.status === 401 || answer.status === 404) return null;
  // A banned account reads as signed out. Thrown, its 403 would make the error boundary retry forever.
  // The login page then shows Better Auth's `BANNED_USER` refusal.
  if (answer.status === 403 && answer.code === "ACCOUNT_BANNED") return null;
  throw new ApiUnavailableError(answer.status);
});

/** Where the signed-in person lands (`GET /api/v1/landing`), or `null` without a session. */
export const getServerLanding = cache(async (): Promise<LandingDTO | null> => {
  const requestHeaders = await forwardedHeaders();
  if (!requestHeaders) return null;
  const answer = await fetchApi("GET /api/v1/landing", requestHeaders);
  if (answer.ok) return answer.body.data;
  if (answer.status === 401 || answer.status === 404) return null;
  throw new ApiUnavailableError(answer.status);
});

/** The path to come back to after signing in. */
export async function getRequestPathname(): Promise<string | null> {
  const headersList = await headers();
  return headersList.get(PATHNAME_HEADER);
}

/**
 * Call it from each admin page, not only the layout: `notFound()` from a layout leaves the status at 200.
 * The layout's own check is only a backstop. The API checks the role again on every admin endpoint.
 */
export async function requirePlatformAdminPage(): Promise<void> {
  const user = await getServerSession();
  if (!isPlatformAdmin(user?.role)) notFound();
}
