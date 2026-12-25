import { describe, expect, it } from "bun:test";
import { ORGANIZATION_PERMISSIONS, type OrganizationAct } from "@app/types";
import { ORGANIZATION_ROLES, type OrganizationRole } from "@app/types/modules/auth/enums";
import { may } from "../src/permissions";

const ACTS = Object.keys(ORGANIZATION_PERMISSIONS) as OrganizationAct[];

/**
 * Written out again by hand on purpose. A policy change fails here until this
 * table says it too, whereas comparing with the table itself would pass any policy.
 */
const POLICY: Record<OrganizationAct, Record<OrganizationRole, boolean>> = {
  renameOrganization: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  deleteOrganization: {
    owner: true,
    admin: false,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  inviteMember: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  cancelInvitation: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  changeRole: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  removeMember: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  manageOwners: {
    owner: true,
    admin: false,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  readAuditLog: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  manageAi: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  share: {
    owner: true,
    admin: true,
    editor: true,
    commenter: false,
    viewer: false,
    guest: false,
  },
  readArchives: {
    owner: true,
    admin: true,
    editor: true,
    commenter: false,
    viewer: false,
    guest: false,
  },
  restoreArchived: {
    owner: true,
    admin: true,
    editor: true,
    commenter: false,
    viewer: false,
    guest: false,
  },
  purgeArchived: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
  createProject: {
    owner: true,
    admin: true,
    editor: true,
    commenter: false,
    viewer: false,
    guest: false,
  },
  readBounds: {
    owner: true,
    admin: true,
    editor: true,
    commenter: true,
    viewer: true,
    guest: false,
  },
  manageAgentLinks: {
    owner: true,
    admin: true,
    editor: false,
    commenter: false,
    viewer: false,
    guest: false,
  },
};

describe("may", () => {
  it("answers the product's policy, act by act and role by role", () => {
    const answered = Object.fromEntries(
      ACTS.map((act) => [
        act,
        Object.fromEntries(ORGANIZATION_ROLES.map((role) => [role, may(act, role)])),
      ]),
    );
    expect(answered).toEqual(POLICY);
  });

  it("reads a membership holding several roles by any role it holds", () => {
    expect(may("deleteOrganization", "editor,owner")).toBe(true);
    expect(may("changeRole", "editor, admin")).toBe(true);
  });

  it("grants nothing to no role or an unknown one", () => {
    for (const act of ACTS) {
      expect(may(act, null)).toBe(false);
      expect(may(act, "billing")).toBe(false);
    }
  });
});
