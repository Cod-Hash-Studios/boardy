import { and, asc, eq } from "drizzle-orm";
import { invitation, member, organization, session, user } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import type { IsolationSuite } from "../../../helpers/isolation";
import { type RealAuthClient, signedIn, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

const app = createTestApp();

/**
 * Alice owns A, Bob owns B, Gail is B's member, Hugo holds B's invitation.
 * Alice is the outsider and an owner, so a refusal is never about her role.
 */
interface World {
  alice: RealAuthClient;
  orgA: string;
  bob: RealAuthClient;
  orgB: string;
  gail: RealAuthClient;
  gailMemberId: string;
  hugo: RealAuthClient;
  pendingInvitationId: string;
}

const GUEST = "gail@example.test";
const INVITEE = "hugo@example.test";

async function invite(owner: RealAuthClient, organizationId: string, email: string) {
  const sent = await owner.call<{ id: string }>("/api/auth/organization/invite-member", {
    organizationId,
    email,
    role: "editor",
  });
  if (sent.status !== 200) throw new Error(`invite-member answered ${sent.status}`);
  return sent.json.id;
}

async function arrange(): Promise<World> {
  const a = await signUpWithOrganization(app, "alice@example.test", "Alpha");
  const b = await signUpWithOrganization(app, "bob@example.test", "Beta");
  const gail = await signedIn(app, GUEST);
  const invitationId = await invite(b.client, b.organizationId, GUEST);
  const accepted = await gail.call("/api/auth/organization/accept-invitation", { invitationId });
  if (accepted.status !== 200) throw new Error(`accept-invitation answered ${accepted.status}`);
  const [joined] = await db
    .select({ id: member.id })
    .from(member)
    .innerJoin(user, eq(member.userId, user.id))
    .where(and(eq(user.email, GUEST), eq(member.organizationId, b.organizationId)));
  if (!joined) throw new Error("Gail did not join B");
  // A second organization, so B is not the last Bob would delete.
  const other = await b.client.call("/api/auth/organization/create", {
    name: "Beta Two",
    slug: "beta-two",
    keepCurrentActiveOrganization: true,
  });
  if (other.status !== 200) throw new Error(`organization/create answered ${other.status}`);
  const hugo = await signedIn(app, INVITEE);
  const pendingInvitationId = await invite(b.client, b.organizationId, INVITEE);
  // No active organization, so the set-active case can observe a change.
  await b.client.call("/api/auth/organization/set-active", { organizationId: null });
  return {
    alice: a.client,
    orgA: a.organizationId,
    bob: b.client,
    orgB: b.organizationId,
    gail,
    gailMemberId: joined.id,
    hugo,
    pendingInvitationId,
  };
}

const membersOf = async (organizationId: string) =>
  db
    .select({ userId: member.userId, role: member.role })
    .from(member)
    .where(eq(member.organizationId, organizationId))
    .orderBy(asc(member.userId));

const invitationsOf = async (organizationId: string) =>
  db
    .select({ email: invitation.email, status: invitation.status })
    .from(invitation)
    .where(eq(invitation.organizationId, organizationId))
    .orderBy(asc(invitation.email));

const organizationRow = async (organizationId: string) =>
  (
    await db
      .select({ name: organization.name, deletedAt: organization.deletedAt })
      .from(organization)
      .where(eq(organization.id, organizationId))
  )[0] ?? null;

/**
 * Every endpoint opened in `OPEN_AUTH_PATHS`. The codes are Better Auth's
 * own. The `before` hook answers a foreign organization, member or
 * invitation as one that does not exist (`foreign-rows.ts`).
 */
export const organizationsIsolation: IsolationSuite<World> = {
  module: "auth",
  reset: async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  },
  arrange,
  cases: [
    {
      operation: "GET /api/auth/organization/get-full-organization",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call(
          `/api/auth/organization/get-full-organization?organizationId=${world.orgB}`,
        ),
      expect: { refusedByBetterAuth: { status: 400, code: "ORGANIZATION_NOT_FOUND" } },
    },
    {
      operation: "GET /api/auth/organization/list",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call("/api/auth/organization/list"),
      expect: {
        hides: {
          shows: (json, world) => (json as { id: string }[]).some((org) => org.id === world.orgB),
        },
      },
    },
    {
      // The address is the scope: only the invitations sent to the caller's own.
      operation: "GET /api/auth/organization/list-user-invitations",
      send: (world, sender) =>
        (sender === "insider" ? world.hugo : world.alice).call(
          "/api/auth/organization/list-user-invitations",
        ),
      expect: {
        hides: {
          shows: (json, world) =>
            (json as { organizationId: string }[]).some(
              (sent) => sent.organizationId === world.orgB,
            ),
        },
      },
    },
    {
      operation: "POST /api/auth/organization/set-active",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call("/api/auth/organization/set-active", {
          organizationId: world.orgB,
        }),
      expect: { refusedByBetterAuth: { status: 400, code: "ORGANIZATION_NOT_FOUND" } },
      // Only B's sessions: Better Auth clears the refused caller's own active organization.
      state: async (world) =>
        (
          await db
            .select({ userId: session.userId })
            .from(session)
            .where(eq(session.activeOrganizationId, world.orgB))
        )
          .map((row) => row.userId)
          .sort(),
    },
    {
      operation: "POST /api/auth/organization/delete",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call("/api/auth/organization/delete", {
          organizationId: world.orgB,
        }),
      expect: { refusedByBetterAuth: { status: 400, code: "ORGANIZATION_NOT_FOUND" } },
      state: (world) => organizationRow(world.orgB),
    },
    {
      operation: "POST /api/auth/organization/invite-member",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call(
          "/api/auth/organization/invite-member",
          { organizationId: world.orgB, email: "ivan@example.test", role: "editor" },
        ),
      expect: { refusedByBetterAuth: { status: 400, code: "ORGANIZATION_NOT_FOUND" } },
      state: (world) => invitationsOf(world.orgB),
    },
    {
      operation: "POST /api/auth/organization/update-member-role",
      variant: "naming its own organization and the other's member",
      send: (world, sender) =>
        sender === "insider"
          ? world.bob.call("/api/auth/organization/update-member-role", {
              organizationId: world.orgB,
              memberId: world.gailMemberId,
              role: "admin",
            })
          : world.alice.call("/api/auth/organization/update-member-role", {
              organizationId: world.orgA,
              memberId: world.gailMemberId,
              role: "admin",
            }),
      expect: { refusedByBetterAuth: { status: 400, code: "MEMBER_NOT_FOUND" } },
      state: (world) => membersOf(world.orgB),
    },
    {
      operation: "POST /api/auth/organization/update-member-role",
      variant: "naming the other organization",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call(
          "/api/auth/organization/update-member-role",
          { organizationId: world.orgB, memberId: world.gailMemberId, role: "admin" },
        ),
      expect: { refusedByBetterAuth: { status: 400, code: "ORGANIZATION_NOT_FOUND" } },
      state: (world) => membersOf(world.orgB),
    },
    {
      operation: "POST /api/auth/organization/remove-member",
      variant: "naming its own organization and the other's member",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call(
          "/api/auth/organization/remove-member",
          {
            organizationId: sender === "insider" ? world.orgB : world.orgA,
            memberIdOrEmail: world.gailMemberId,
          },
        ),
      expect: { refusedByBetterAuth: { status: 400, code: "MEMBER_NOT_FOUND" } },
      state: (world) => membersOf(world.orgB),
    },
    {
      operation: "POST /api/auth/organization/remove-member",
      variant: "naming the other organization",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call(
          "/api/auth/organization/remove-member",
          { organizationId: world.orgB, memberIdOrEmail: world.gailMemberId },
        ),
      expect: { refusedByBetterAuth: { status: 400, code: "ORGANIZATION_NOT_FOUND" } },
      state: (world) => membersOf(world.orgB),
    },
    {
      operation: "POST /api/auth/organization/cancel-invitation",
      send: (world, sender) =>
        (sender === "insider" ? world.bob : world.alice).call(
          "/api/auth/organization/cancel-invitation",
          { invitationId: world.pendingInvitationId },
        ),
      expect: { refusedByBetterAuth: { status: 400, code: "INVITATION_NOT_FOUND" } },
      state: (world) => invitationsOf(world.orgB),
    },
    {
      operation: "POST /api/auth/organization/leave",
      // Bob is B's only owner, whom Better Auth keeps from leaving: its member Gail leaves.
      send: (world, sender) =>
        (sender === "insider" ? world.gail : world.alice).call("/api/auth/organization/leave", {
          organizationId: world.orgB,
        }),
      expect: { refusedByBetterAuth: { status: 400, code: "ORGANIZATION_NOT_FOUND" } },
      state: (world) => membersOf(world.orgB),
    },
    {
      operation: "GET /api/auth/organization/get-invitation",
      send: (world, sender) =>
        (sender === "insider" ? world.hugo : world.alice).call(
          `/api/auth/organization/get-invitation?id=${world.pendingInvitationId}`,
        ),
      expect: {
        refusedByBetterAuth: { status: 403, code: "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION" },
      },
    },
    {
      operation: "POST /api/auth/organization/accept-invitation",
      send: (world, sender) =>
        (sender === "insider" ? world.hugo : world.alice).call(
          "/api/auth/organization/accept-invitation",
          { invitationId: world.pendingInvitationId },
        ),
      expect: {
        refusedByBetterAuth: { status: 403, code: "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION" },
      },
      state: async (world) => ({
        members: await membersOf(world.orgB),
        invitations: await invitationsOf(world.orgB),
      }),
    },
    {
      operation: "POST /api/auth/organization/reject-invitation",
      send: (world, sender) =>
        (sender === "insider" ? world.hugo : world.alice).call(
          "/api/auth/organization/reject-invitation",
          { invitationId: world.pendingInvitationId },
        ),
      expect: {
        refusedByBetterAuth: { status: 403, code: "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION" },
      },
      state: (world) => invitationsOf(world.orgB),
    },
  ],
};
