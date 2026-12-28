import { seedMeProfile } from "@app/data/modules/users/queries";
import { createQueryClient } from "@app/data/query-client";
import type { Locale } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import {
  aProfile,
  ORGANIZATION_A as TESTING_A,
  ORGANIZATION_B as TESTING_B,
} from "@app/types/modules/users/testing";
import type { QueryClient } from "@tanstack/react-query";

/**
 * Fixed to English, not `DEFAULT_LOCALE`, so tests' English literals hold when a fork changes its default.
 */
export const TEST_LOCALE: Locale = "en";

/** Keeps the app's retry policy without the delay, which cost each unanswered read a second. */
export function testQueryClient(): QueryClient {
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, retryDelay: 0 } });
  return queryClient;
}

/** Re-exported because `@app/types/modules/users/testing` exposes them through no other door. */
export const ORGANIZATION_A = TESTING_A;
export const ORGANIZATION_B = TESTING_B;

export function profile(overrides: Partial<UserProfileDTO> = {}): UserProfileDTO {
  return aProfile({ locale: TEST_LOCALE, ...overrides });
}

/** Seeded as the `(app)` layout does before any page renders. */
export function signedInCache(user: UserProfileDTO = profile()): QueryClient {
  const queryClient = testQueryClient();
  seedMeProfile(queryClient, user);
  return queryClient;
}

/** Shaped as Better Auth's `get-full-organization` returns it. */
export function fullOrganization(
  id: string,
  name: string,
  owner: UserProfileDTO = profile(),
): Record<string, unknown> {
  return {
    id,
    name,
    slug: `${name.toLowerCase()}-slug`,
    logo: null,
    metadata: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    members: [
      {
        id: `member-of-${id}`,
        organizationId: id,
        userId: owner.id,
        role: "owner",
        createdAt: "2026-01-01T00:00:00.000Z",
        user: { id: owner.id, name: owner.name, email: owner.email, image: null },
      },
    ],
    invitations: [],
  };
}

export interface SentRequest {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}

export function sentRequest(input: RequestInfo | URL, init?: RequestInit): SentRequest {
  const url = new URL(
    input instanceof Request ? input.url : String(input),
    "http://localhost:3000",
  );
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  return {
    method: (init?.method ?? "GET").toUpperCase(),
    url,
    headers: new Headers(init?.headers),
    body,
  };
}
