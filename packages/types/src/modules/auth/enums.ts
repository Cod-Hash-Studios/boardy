/*
 * Role columns stay `text`, not pg enums, because Better Auth owns them and may write several
 * roles comma-separated.
 */

export const USER_ROLES = ["user", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** The operator of the whole system. */
export const PLATFORM_ADMIN_ROLE = "admin" satisfies UserRole;

/**
 * Highest first, so a badge with room for one shows the highest a member holds.
 * `guest` opens nothing by itself: a share does (decision 0027).
 */
export const ORGANIZATION_ROLES = [
  "owner",
  "admin",
  "editor",
  "commenter",
  "viewer",
  "guest",
] as const;
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

/** Given to the creator. Better Auth keeps at least one per organization and lets only an owner grant it. */
export const OWNER_ROLE = "owner" satisfies OrganizationRole;

/** A share's role: the code calls a guest's row a membership, the product never does. */
export const GUEST_ROLE = "guest" satisfies OrganizationRole;

/** Read when a stored role is empty, and Better Auth's default for a member added without one. */
export const DEFAULT_ROLE = "viewer" satisfies OrganizationRole;

/** An owner is promoted from the members, never invited; `guest` is sent by a share alone. */
export const INVITATION_ROLES = [
  "admin",
  "editor",
  "commenter",
  "viewer",
  "guest",
] as const satisfies readonly OrganizationRole[];

/** A member's roles: the members' page lists, grants and counts these, never `guest`. */
export const MEMBER_ROLES = [
  "owner",
  "admin",
  "editor",
  "commenter",
  "viewer",
] as const satisfies readonly OrganizationRole[];
export type MemberRole = (typeof MEMBER_ROLES)[number];

/** The roles the members' page offers when inviting. */
export const MEMBER_INVITATION_ROLES = [
  "admin",
  "editor",
  "commenter",
  "viewer",
] as const satisfies readonly (typeof INVITATION_ROLES)[number][];
