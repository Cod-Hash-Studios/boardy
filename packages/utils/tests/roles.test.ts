import { describe, expect, it } from "bun:test";
import { USER_ROLES } from "@app/types/modules/auth/enums";
import {
  hasRole,
  isOwner,
  isPlatformAdmin,
  organizationRoleOf,
  parseRoles,
  primaryRole,
  rolesOf,
} from "../src/roles";

describe("rolesOf", () => {
  it("reads a single role", () => {
    expect(rolesOf("owner")).toEqual(["owner"]);
  });

  it("reads the several a membership may hold", () => {
    expect(rolesOf("owner,admin")).toEqual(["owner", "admin"]);
  });

  it("trims, because a row written before roles were checked may hold spaces", () => {
    // `invitation.role` was stored as the caller sent it.
    expect(rolesOf("owner, admin")).toEqual(["owner", "admin"]);
  });

  it("treats null, undefined and empty as no roles at all", () => {
    expect(rolesOf(null)).toEqual([]);
    expect(rolesOf(undefined)).toEqual([]);
    expect(rolesOf("")).toEqual([]);
    expect(rolesOf(",,")).toEqual([]);
  });
});

describe("hasRole", () => {
  it("matches a role held alongside others", () => {
    expect(hasRole("owner,admin", "owner")).toBe(true);
    expect(hasRole("member,admin", "owner", "admin")).toBe(true);
  });

  it("does not match a role that is merely a substring", () => {
    // A plain `includes()` on the raw string would say true here.
    expect(hasRole("administrator", "admin")).toBe(false);
    expect(hasRole("co-owner", "owner")).toBe(false);
  });

  it("refuses when the role is absent, null or empty", () => {
    expect(hasRole("editor", "owner", "admin")).toBe(false);
    expect(hasRole(null, "owner")).toBe(false);
    expect(hasRole("", "owner")).toBe(false);
  });
});

describe("primaryRole", () => {
  it("picks the highest role, whatever the stored order", () => {
    // `tRoles("owner,admin")` is a key that does not exist.
    expect(primaryRole("owner,admin")).toBe("owner");
    expect(primaryRole("admin,owner")).toBe("owner");
    expect(primaryRole("member,admin")).toBe("admin");
  });

  it("returns an unknown role as-is rather than inventing a fallback", () => {
    expect(primaryRole("billing")).toBe("billing");
  });

  it("falls back to member for no role at all", () => {
    expect(primaryRole(null)).toBe("viewer");
    expect(primaryRole("")).toBe("viewer");
  });
});

describe("isOwner and isPlatformAdmin", () => {
  it("read the owner's and the operator's role among others", () => {
    expect(isOwner("admin,owner")).toBe(true);
    expect(isOwner("admin")).toBe(false);
    expect(isPlatformAdmin("user,admin")).toBe(true);
    expect(isPlatformAdmin("user")).toBe(false);
    expect(isPlatformAdmin(null)).toBe(false);
  });
});

describe("parseRoles", () => {
  it("reads the roles a request names, as a string or an array", () => {
    expect(parseRoles("admin", USER_ROLES)).toEqual(["admin"]);
    expect(parseRoles("user,admin", USER_ROLES)).toEqual(["user", "admin"]);
    expect(parseRoles(["user", "admin"], USER_ROLES)).toEqual(["user", "admin"]);
  });

  it("refuses a role spelled otherwise, which Better Auth would store as sent", () => {
    for (const input of [
      " admin",
      "admin ",
      "user, admin",
      "Admin",
      "",
      "user,,admin",
      [],
      [1],
      null,
    ]) {
      expect({ input, roles: parseRoles(input, USER_ROLES) }).toEqual({ input, roles: null });
    }
  });
});

describe("organizationRoleOf", () => {
  it("is the highest known role, whatever the order the column holds them in", () => {
    expect(organizationRoleOf("member,owner")).toBe("owner");
    expect(organizationRoleOf("billing, admin")).toBe("admin");
    expect(organizationRoleOf("editor")).toBe("editor");
  });

  it("is unknown for a role the product does not manage, a member for none, as primaryRole reads it", () => {
    expect(organizationRoleOf("billing")).toBe("unknown");
    expect([organizationRoleOf(null), primaryRole(null)]).toEqual(["viewer", "viewer"]);
    expect(organizationRoleOf("")).toBe("viewer");
    expect(organizationRoleOf(" , ")).toBe("viewer");
  });
});
