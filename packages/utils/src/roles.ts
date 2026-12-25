import {
  DEFAULT_ROLE,
  ORGANIZATION_ROLES,
  type OrganizationRole,
  OWNER_ROLE,
  PLATFORM_ADMIN_ROLE,
} from "@app/types/modules/auth/enums";

/**
 * Better Auth stores roles as one comma-joined string, so never compare a
 * role with `===` or split it by hand: `"owner,admin"` would match neither.
 *
 * `trim()` because older rows may hold `"owner, admin"`, as Better Auth trims
 * where it checks a role.
 */
export function rolesOf(role: string | null | undefined): string[] {
  if (!role) return [];
  return role
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function hasRole(role: string | null | undefined, ...allowed: readonly string[]): boolean {
  const held = rolesOf(role);
  return allowed.some((candidate) => held.includes(candidate));
}

export function isOwner(role: string | null | undefined): boolean {
  return hasRole(role, OWNER_ROLE);
}

export function isPlatformAdmin(role: string | null | undefined): boolean {
  return hasRole(role, PLATFORM_ADMIN_ROLE);
}

/**
 * The highest role, so `"member,owner"` reads as owner. An unknown role is
 * returned as is, because a fallback would hide a role the UI does not know.
 */
export function primaryRole(role: string | null | undefined): string {
  const held = rolesOf(role);
  return (
    ORGANIZATION_ROLES.find((candidate) => held.includes(candidate)) ?? held[0] ?? DEFAULT_ROLE
  );
}

/**
 * Like `primaryRole()`, but typed, with `"unknown"` for roles outside
 * `ORGANIZATION_ROLES`. An edit control disables itself on `"unknown"` rather
 * than replace a role it cannot show.
 */
export function organizationRoleOf(role: string | null | undefined): OrganizationRole | "unknown" {
  const held = rolesOf(role);
  if (held.length === 0) return DEFAULT_ROLE;
  return ORGANIZATION_ROLES.find((candidate) => held.includes(candidate)) ?? "unknown";
}

/**
 * Requires the exact spelling. Better Auth trims a role to check it but
 * stores the string it was sent, so `" admin"` would pass and be stored as is.
 */
export function parseRoles<R extends string>(input: unknown, allowed: readonly R[]): R[] | null {
  const entries = Array.isArray(input) ? input : [input];
  if (entries.length === 0) return null;
  const roles: R[] = [];
  for (const entry of entries) {
    if (typeof entry !== "string") return null;
    for (const role of entry.split(",")) {
      if (!(allowed as readonly string[]).includes(role)) return null;
      roles.push(role as R);
    }
  }
  return roles;
}
