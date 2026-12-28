import "server-only";
import { ORGANIZATION_HEADER } from "@app/types";
import type { LandingDTO, OnboardingDTO } from "@app/types/modules/access/dto";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import type { LibraryDevice } from "@app/types/modules/library/enums";
import { LIBRARY_LIMITS } from "@app/types/modules/library/limits";
import type { StartDTO } from "@app/types/modules/start/dto";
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

/** The signed-in person's start while one goes on (STA-14), or `null`. */
export const getServerStart = cache(async (): Promise<StartDTO | null> => {
  const requestHeaders = await forwardedHeaders();
  if (!requestHeaders) return null;
  const answer = await fetchApi("GET /api/v1/start", requestHeaders);
  if (answer.ok) return answer.body.data.start;
  if (answer.status === 401 || answer.status === 404) return null;
  throw new ApiUnavailableError(answer.status);
});

/**
 * The references, the nearest to these words first; none from a server that has no library, or
 * that does not answer: the page then shows the pictures it carries.
 */
export async function getServerLibrary(
  organizationId: string,
  {
    words,
    limit = LIBRARY_LIMITS.answered,
    device,
  }: { words?: string; limit?: number; device?: LibraryDevice },
): Promise<LibraryCardDTO[]> {
  const requestHeaders = await forwardedHeaders();
  if (!requestHeaders) return [];
  const answer = await fetchApi(
    "GET /api/v1/library",
    { ...requestHeaders, [ORGANIZATION_HEADER]: organizationId },
    {
      ...(words ? { words: words.slice(0, LIBRARY_LIMITS.words) } : {}),
      ...(device ? { device } : {}),
      limit: String(limit),
    },
  ).catch(() => null);
  return answer?.ok ? answer.body.data : [];
}

/** What the onboarding asks this person, by the invitation they followed, if any (ONB-01). */
export async function getServerOnboarding(invitationId?: string): Promise<OnboardingDTO | null> {
  const requestHeaders = await forwardedHeaders();
  if (!requestHeaders) return null;
  const query = invitationId ? { invitation: invitationId } : undefined;
  const answer = await fetchApi("GET /api/v1/onboarding", requestHeaders, query);
  if (answer.ok) return answer.body.data;
  if (answer.status >= 500) throw new ApiUnavailableError(answer.status);
  return null;
}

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
