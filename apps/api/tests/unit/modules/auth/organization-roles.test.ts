import { describe, expect, it } from "bun:test";
import type { OrganizationAct } from "@app/types";
import { ORGANIZATION_ROLES, type OrganizationRole } from "@app/types/modules/auth/enums";
import { may } from "@app/utils/permissions";
import { organizationAccess } from "../../../../src/modules/auth/organization-roles";

/**
 * Literals, never read from `ORGANIZATION_PERMISSIONS`, so a grant added to the table turns
 * this red. Both readers are held to it: `may()` and Better Auth's roles. Who manages owners
 * is Better Auth's `creatorRole`, proven in `integration/modules/auth/organizations.test.ts`.
 */
const EXPECTED: Record<OrganizationRole, Record<OrganizationAct, boolean>> = {
  owner: {
    renameOrganization: true,
    deleteOrganization: true,
    inviteMember: true,
    cancelInvitation: true,
    changeRole: true,
    removeMember: true,
    manageOwners: true,
    readAuditLog: true,
    manageAi: true,
    share: true,
    readArchives: true,
    restoreArchived: true,
    purgeArchived: true,
    createProject: true,
    readBounds: true,
    manageAgentLinks: true,
  },
  admin: {
    renameOrganization: true,
    deleteOrganization: false,
    inviteMember: true,
    cancelInvitation: true,
    changeRole: true,
    removeMember: true,
    manageOwners: false,
    readAuditLog: true,
    manageAi: true,
    share: true,
    readArchives: true,
    restoreArchived: true,
    purgeArchived: true,
    createProject: true,
    readBounds: true,
    manageAgentLinks: true,
  },
  editor: {
    renameOrganization: false,
    deleteOrganization: false,
    inviteMember: false,
    cancelInvitation: false,
    changeRole: false,
    removeMember: false,
    manageOwners: false,
    readAuditLog: false,
    manageAi: false,
    share: true,
    readArchives: true,
    restoreArchived: true,
    purgeArchived: false,
    createProject: true,
    readBounds: true,
    manageAgentLinks: false,
  },
  commenter: {
    renameOrganization: false,
    deleteOrganization: false,
    inviteMember: false,
    cancelInvitation: false,
    changeRole: false,
    removeMember: false,
    manageOwners: false,
    readAuditLog: false,
    manageAi: false,
    share: false,
    readArchives: false,
    restoreArchived: false,
    purgeArchived: false,
    createProject: false,
    readBounds: true,
    manageAgentLinks: false,
  },
  viewer: {
    renameOrganization: false,
    deleteOrganization: false,
    inviteMember: false,
    cancelInvitation: false,
    changeRole: false,
    removeMember: false,
    manageOwners: false,
    readAuditLog: false,
    manageAi: false,
    share: false,
    readArchives: false,
    restoreArchived: false,
    purgeArchived: false,
    createProject: false,
    readBounds: true,
    manageAgentLinks: false,
  },
  guest: {
    renameOrganization: false,
    deleteOrganization: false,
    inviteMember: false,
    cancelInvitation: false,
    changeRole: false,
    removeMember: false,
    manageOwners: false,
    readAuditLog: false,
    manageAi: false,
    share: false,
    readArchives: false,
    restoreArchived: false,
    purgeArchived: false,
    createProject: false,
    readBounds: false,
    manageAgentLinks: false,
  },
};

/** The plugin statements each act checks. */
const PLUGIN_CHECKS = {
  renameOrganization: { organization: ["update"] },
  deleteOrganization: { organization: ["delete"] },
  inviteMember: { invitation: ["create"] },
  cancelInvitation: { invitation: ["cancel"] },
  changeRole: { member: ["update"] },
  removeMember: { member: ["delete"] },
} as const;

describe("an organization's roles", () => {
  it("are three, each written out below", () => {
    expect<string[]>([...ORGANIZATION_ROLES].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it("let each role do what the table below says, as may() answers", () => {
    const answered = Object.fromEntries(
      ORGANIZATION_ROLES.map((role) => [
        role,
        Object.fromEntries(
          (Object.keys(EXPECTED[role]) as OrganizationAct[]).map((act) => [act, may(act, role)]),
        ),
      ]),
    );
    expect(answered).toEqual(EXPECTED);
  });

  it("let each role do in Better Auth's plugin what the table below says", () => {
    for (const role of ORGANIZATION_ROLES)
      for (const [act, request] of Object.entries(PLUGIN_CHECKS) as [
        keyof typeof PLUGIN_CHECKS,
        (typeof PLUGIN_CHECKS)[keyof typeof PLUGIN_CHECKS],
      ][]) {
        const allowed = organizationAccess.roles[role].authorize(request).success;
        expect({ role, act, allowed }).toEqual({ role, act, allowed: EXPECTED[role][act] });
      }
  });
});
