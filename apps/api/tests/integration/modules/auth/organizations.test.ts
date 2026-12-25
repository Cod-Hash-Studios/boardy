import { beforeEach, describe, expect, it } from "bun:test";
import { and, asc, eq } from "drizzle-orm";
import { invitation, member, organization, user } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { describeIsolation } from "../../../helpers/isolation";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";
import { organizationsIsolation } from "./organizations.isolation";

/** Through the real instance: one organization's owner never reaches another's. */
describe("/api/auth/organization/*", () => {
  describeIsolation(organizationsIsolation, () => {
    /**
     * Better Auth checks the owner rule and the role before it compares
     * organizations. Without the hook its refusal would tell another
     * organization's id from an id of nobody.
     */
    describe("an id of another organization's row", () => {
      const ownerOfB = async (organizationId: string) => {
        const [owner] = await db
          .select({ id: member.id })
          .from(member)
          .where(and(eq(member.organizationId, organizationId), eq(member.role, "owner")));
        if (!owner) throw new Error("B has no owner");
        return owner.id;
      };

      it.each([
        ["naming its own organization", true],
        ["naming none, so acting in its active one", false],
      ])("on remove-member, %s, answers as an id of nobody", async (_, namesOwn) => {
        const world = await organizationsIsolation.arrange();
        const remove = (memberIdOrEmail: string) =>
          world.alice.call("/api/auth/organization/remove-member", {
            ...(namesOwn ? { organizationId: world.orgA } : {}),
            memberIdOrEmail,
          });
        const foreign = await remove(await ownerOfB(world.orgB));
        const nobody = await remove(crypto.randomUUID());
        expect(nobody.status).toBe(400);
        expect({ status: foreign.status, json: foreign.json }).toEqual({
          status: nobody.status,
          json: nobody.json,
        });
      });

      it("on update-member-role answers as an id of nobody", async () => {
        const world = await organizationsIsolation.arrange();
        const update = (memberId: string) =>
          world.alice.call("/api/auth/organization/update-member-role", {
            organizationId: world.orgA,
            memberId,
            role: "admin",
          });
        const foreign = await update(await ownerOfB(world.orgB));
        const nobody = await update(crypto.randomUUID());
        expect(nobody.status).toBe(400);
        expect({ status: foreign.status, json: foreign.json }).toEqual({
          status: nobody.status,
          json: nobody.json,
        });
      });

      /**
       * Every request naming an organization by id or slug. The `before` hook
       * answers for all of them, whatever each endpoint would say.
       */
      const NAMING: [string, (named: Record<string, string>) => [string, unknown?]][] = [
        [
          "get-full-organization",
          (named) => [`/api/auth/organization/get-full-organization?${new URLSearchParams(named)}`],
        ],
        ["set-active", (named) => ["/api/auth/organization/set-active", named]],
        ["delete", (named) => ["/api/auth/organization/delete", named]],
        ["leave", (named) => ["/api/auth/organization/leave", named]],
        [
          "invite-member",
          (named) => [
            "/api/auth/organization/invite-member",
            { ...named, email: "ivan@example.test", role: "editor" },
          ],
        ],
        [
          "update-member-role",
          (named) => [
            "/api/auth/organization/update-member-role",
            { ...named, memberId: crypto.randomUUID(), role: "admin" },
          ],
        ],
        [
          "remove-member",
          (named) => [
            "/api/auth/organization/remove-member",
            { ...named, memberIdOrEmail: crypto.randomUUID() },
          ],
        ],
      ];

      it.each(NAMING)(
        "on %s, an organization the caller is not in answers as none",
        async (_, ask) => {
          const world = await organizationsIsolation.arrange();
          const [b] = await db
            .select({ slug: organization.slug })
            .from(organization)
            .where(eq(organization.id, world.orgB));
          const send = (named: Record<string, string>) => world.alice.call(...ask(named));
          const answers = [
            await send({ organizationId: world.orgB }),
            await send({ organizationId: crypto.randomUUID() }),
          ];
          // Where the endpoint takes a slug too.
          if (_ === "get-full-organization" || _ === "set-active")
            answers.push(
              await send({ organizationSlug: b?.slug ?? "" }),
              await send({ organizationSlug: "nobody-s-organization" }),
              // Better Auth prefers the slug: one's own id beside it names nothing.
              await send({ organizationId: world.orgA, organizationSlug: b?.slug ?? "" }),
              await send({ organizationId: world.orgA, organizationSlug: "nobody-s-organization" }),
            );
          for (const answer of answers)
            expect({ status: answer.status, json: answer.json }).toEqual({
              status: 400,
              json: { code: "ORGANIZATION_NOT_FOUND", message: "Organization not found" },
            });
        },
      );

      it("on cancel-invitation answers as an id of nobody", async () => {
        const world = await organizationsIsolation.arrange();
        const cancel = (invitationId: string) =>
          world.alice.call("/api/auth/organization/cancel-invitation", { invitationId });
        const foreign = await cancel(world.pendingInvitationId);
        const nobody = await cancel(crypto.randomUUID());
        expect(nobody.status).toBe(400);
        expect({ status: foreign.status, json: foreign.json }).toEqual({
          status: nobody.status,
          json: nobody.json,
        });
      });
    });
  });
});

/**
 * Only an owner grants, changes or removes an owner: Better Auth's rule for
 * `creatorRole`, which `config.ts` sets to `OWNER_ROLE`. Run through the real
 * instance so an upgrade that changes the rule fails here.
 */
describe("an organization's owners", () => {
  const app = createTestApp();

  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  /** Olivia owns the organization, alone; Adam is its admin, Mia its member. */
  async function arrange() {
    const owner = await signUpWithOrganization(app, "olivia@example.test", "Orchard");
    const join = async (email: string, role: "admin" | "editor") => {
      const client = new RealAuthClient(app);
      expect((await client.signIn(email)).status).toBe(200);
      const sent = await owner.client.call<{ id: string }>("/api/auth/organization/invite-member", {
        organizationId: owner.organizationId,
        email,
        role,
      });
      expect(sent.status).toBe(200);
      const accepted = await client.call("/api/auth/organization/accept-invitation", {
        invitationId: sent.json.id,
      });
      expect(accepted.status).toBe(200);
      return client;
    };
    const adam = await join("adam@example.test", "admin");
    const mia = await join("mia@example.test", "editor");
    const memberIdOf = async (email: string) => {
      const [row] = await db
        .select({ id: member.id })
        .from(member)
        .innerJoin(user, eq(member.userId, user.id))
        .where(and(eq(member.organizationId, owner.organizationId), eq(user.email, email)));
      if (!row) throw new Error(`${email} is no member`);
      return row.id;
    };
    return { owner, adam, mia, organizationId: owner.organizationId, memberIdOf };
  }

  const rolesOf = async (organizationId: string) =>
    db
      .select({ email: user.email, role: member.role })
      .from(member)
      .innerJoin(user, eq(member.userId, user.id))
      .where(eq(member.organizationId, organizationId))
      .orderBy(asc(user.email));

  const ROLES = [
    { email: "adam@example.test", role: "admin" },
    { email: "mia@example.test", role: "editor" },
    { email: "olivia@example.test", role: "owner" },
  ];

  it("are never made by an admin, of a member or of themselves", async () => {
    const world = await arrange();
    for (const memberId of [
      await world.memberIdOf("mia@example.test"),
      await world.memberIdOf("adam@example.test"),
    ]) {
      const promoted = await world.adam.call("/api/auth/organization/update-member-role", {
        organizationId: world.organizationId,
        memberId,
        role: "owner",
      });
      expect(promoted.status).toBe(403);
    }
    expect(await rolesOf(world.organizationId)).toEqual(ROLES);
  });

  it("are neither demoted nor removed by an admin", async () => {
    const world = await arrange();
    // A second owner, so the refusal is the owner rule, not the last owner's.
    const promoted = await world.owner.client.call("/api/auth/organization/update-member-role", {
      organizationId: world.organizationId,
      memberId: await world.memberIdOf("mia@example.test"),
      role: "owner",
    });
    expect(promoted.status).toBe(200);
    const owners = [
      { email: "adam@example.test", role: "admin" },
      { email: "mia@example.test", role: "owner" },
      { email: "olivia@example.test", role: "owner" },
    ];
    const olivia = await world.memberIdOf("olivia@example.test");
    const demoted = await world.adam.call("/api/auth/organization/update-member-role", {
      organizationId: world.organizationId,
      memberId: olivia,
      role: "editor",
    });
    expect(demoted.status).toBe(403);
    const removed = await world.adam.call<{ code: string }>(
      "/api/auth/organization/remove-member",
      { organizationId: world.organizationId, memberIdOrEmail: olivia },
    );
    // Better Auth's own code for a non-owner removing an owner, whatever their count.
    expect({ status: removed.status, code: removed.json.code }).toEqual({
      status: 400,
      code: "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER",
    });
    expect(await rolesOf(world.organizationId)).toEqual(owners);
  });

  it("are never invited by an admin", async () => {
    const world = await arrange();
    const invited = await world.adam.call("/api/auth/organization/invite-member", {
      organizationId: world.organizationId,
      email: "nora@example.test",
      role: "owner",
    });
    expect(invited.status).toBe(403);
    expect(
      await db
        .select({ email: invitation.email })
        .from(invitation)
        .where(eq(invitation.email, "nora@example.test")),
    ).toEqual([]);
  });

  /**
   * Written out, not read from `ORGANIZATION_PERMISSIONS`: a test that asks
   * the table passes when the table grants too much. A rename goes through
   * the API's own route, held by `unit/modules/auth/organization-roles.test.ts`.
   */
  it("refuse a member every act on the organization, and change nothing", async () => {
    const world = await arrange();
    const pending = await world.owner.client.call<{ id: string }>(
      "/api/auth/organization/invite-member",
      { organizationId: world.organizationId, email: "nora@example.test", role: "editor" },
    );
    expect(pending.status).toBe(200);
    const adam = await world.memberIdOf("adam@example.test");
    const asMia = (path: string, body: Record<string, unknown>) =>
      world.mia.call(`/api/auth/organization/${path}`, {
        organizationId: world.organizationId,
        ...body,
      });
    const answers = {
      changeRole: (await asMia("update-member-role", { memberId: adam, role: "editor" })).status,
      // Better Auth answers this refusal 401, its own code saying why.
      removeMember: await asMia("remove-member", { memberIdOrEmail: adam }).then(
        (answer) => `${answer.status} ${(answer.json as { code?: string }).code}`,
      ),
      inviteMember: (await asMia("invite-member", { email: "ivy@example.test", role: "editor" }))
        .status,
      cancelInvitation: (await asMia("cancel-invitation", { invitationId: pending.json.id }))
        .status,
      deleteOrganization: (await asMia("delete", {})).status,
    };
    expect(answers).toEqual({
      changeRole: 403,
      removeMember: "401 YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER",
      inviteMember: 403,
      cancelInvitation: 403,
      deleteOrganization: 403,
    });
    expect(await rolesOf(world.organizationId)).toEqual(ROLES);
    expect(
      await db
        .select({ email: invitation.email, status: invitation.status })
        .from(invitation)
        .where(eq(invitation.organizationId, world.organizationId))
        .orderBy(asc(invitation.email)),
    ).toEqual([
      { email: "adam@example.test", status: "accepted" },
      { email: "mia@example.test", status: "accepted" },
      { email: "nora@example.test", status: "pending" },
    ]);
    expect(
      await db
        .select({ name: organization.name, deletedAt: organization.deletedAt })
        .from(organization)
        .where(eq(organization.id, world.organizationId)),
    ).toEqual([{ name: "Orchard", deletedAt: null }]);
  });

  it("refuse an admin the organization's deletion, and let them manage a member", async () => {
    const world = await arrange();
    const deleted = await world.adam.call("/api/auth/organization/delete", {
      organizationId: world.organizationId,
    });
    expect(deleted.status).toBe(403);
    const demoted = await world.adam.call("/api/auth/organization/update-member-role", {
      organizationId: world.organizationId,
      memberId: await world.memberIdOf("mia@example.test"),
      role: "admin",
    });
    expect(demoted.status).toBe(200);
    expect(
      await db
        .select({ deletedAt: organization.deletedAt })
        .from(organization)
        .where(eq(organization.id, world.organizationId)),
    ).toEqual([{ deletedAt: null }]);
  });

  it("hand the role on before the last of them leaves", async () => {
    const world = await arrange();
    // Another organization, so this one is not the last they hold.
    await world.owner.client.call("/api/auth/organization/create", {
      name: "Second",
      slug: "second",
      keepCurrentActiveOrganization: true,
    });
    const alone = await world.owner.client.call<{ code: string }>("/api/auth/organization/leave", {
      organizationId: world.organizationId,
    });
    expect({ status: alone.status, code: alone.json.code }).toEqual({
      status: 400,
      code: "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER",
    });
    expect(await rolesOf(world.organizationId)).toEqual(ROLES);

    const handed = await world.owner.client.call("/api/auth/organization/update-member-role", {
      organizationId: world.organizationId,
      memberId: await world.memberIdOf("adam@example.test"),
      role: "owner",
    });
    expect(handed.status).toBe(200);
    const left = await world.owner.client.call("/api/auth/organization/leave", {
      organizationId: world.organizationId,
    });
    expect(left.status).toBe(200);
    expect(await rolesOf(world.organizationId)).toEqual([
      { email: "adam@example.test", role: "owner" },
      { email: "mia@example.test", role: "editor" },
    ]);
  });
});
