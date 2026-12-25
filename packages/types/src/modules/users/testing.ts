/**
 * Shared DTO builders, so a field added to a DTO is written here once rather than in every test.
 * For tests only.
 */
import type { UserProfileDTO } from "./dto";

export const ORGANIZATION_A = "11111111-1111-4111-8111-111111111111";
/** The person's second organization, or a stranger's. */
export const ORGANIZATION_B = "22222222-2222-4222-8222-222222222222";

/** Active in `ORGANIZATION_A`. */
export function aProfile(overrides: Partial<UserProfileDTO> = {}): UserProfileDTO {
  return {
    id: "0b0c8f8e-3a9d-4c1e-9f2a-6d1e2b3c4d5e",
    name: "Olive",
    email: "olive@example.test",
    image: null,
    emailVerified: true,
    role: "user",
    locale: "fr",
    activeOrganizationId: ORGANIZATION_A,
    createdAt: "2026-01-01T00:00:00.000Z",
    revision: 1,
    ...overrides,
  };
}
