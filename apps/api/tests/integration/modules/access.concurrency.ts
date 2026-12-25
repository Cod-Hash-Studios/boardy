import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { eq } from "drizzle-orm";
import { boards, invitation, projects, shares, user } from "../../../src/db/schema";
import { expectFail } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db, whileLocked } from "../../helpers/db";
import { DELETE, PATCH, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `access` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** An owner signed in, a project of theirs, and a share on it waiting. */
async function sharedProject() {
  const { user: owner, org } = await signInMember("owner");
  const [project] = await db
    .insert(projects)
    .values({ organizationId: org.id, name: "Pomelo", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  const projectId = project?.id as string;
  const [share] = await db
    .insert(shares)
    .values({
      organizationId: org.id,
      projectId,
      pendingEmail: "camille@test.dev",
      access: "view",
      sharedByUserId: owner.id,
    })
    .returning({ id: shares.id });
  return { owner, org, projectId, shareId: share?.id as string };
}

export const ACCESS_CASES = {
  "POST /api/v1/shares": {
    name: "a share to an address whose invitation another share is writing follows that one invitation",
    run: async () => {
      const { owner, org, projectId } = await sharedProject();
      const answer = await beside(
        (tx) =>
          tx`insert into invitation (organization_id, email, role, status, expires_at, inviter_id)
            values (${org.id}, 'julian@test.dev', 'guest', 'pending', now() + interval '2 days', ${owner.id})`,
        () =>
          POST(
            app,
            "/api/v1/shares",
            {
              target: { kind: "project", id: projectId },
              email: "julian@test.dev",
              access: "edit",
            },
            withAuth(),
          ),
      );
      expect(answer.status).toBe(201);
      const sent = await db
        .select()
        .from(invitation)
        .where(eq(invitation.email, "julian@test.dev"));
      expect(sent.length).toBe(1);
    },
  },
  "PATCH /api/v1/shares/{id}": {
    name: "a change read at the revision another raised meanwhile is refused 412",
    run: async () => {
      const { shareId } = await sharedProject();
      const answer = await beside(
        (tx) => tx`update share set access = 'edit', revision = revision + 1 where id = ${shareId}`,
        () =>
          PATCH(
            app,
            `/api/v1/shares/${shareId}`,
            { access: "comment" },
            withAuth({ headers: { "If-Match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect((await db.select().from(shares).where(eq(shares.id, shareId)))[0]?.access).toBe(
        "edit",
      );
    },
  },
  "DELETE /api/v1/shares/{id}": {
    name: "a withdrawal beside another that committed first answers 404 and deletes nothing more",
    run: async () => {
      const { shareId } = await sharedProject();
      const answer = await beside(
        (tx) => tx`delete from share where id = ${shareId}`,
        () => DELETE(app, `/api/v1/shares/${shareId}`, withAuth()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "SHARE_NOT_FOUND");
    },
  },
  "POST /api/v1/onboarding": {
    name: "an onboarding beside another that finished first answers 409 and writes nothing",
    run: async () => {
      const { user: person } = await signInMember("owner");
      const answer = await beside(
        (tx) => tx`update "user" set name = 'Held', onboarded_at = now() where id = ${person.id}`,
        () =>
          POST(app, "/api/v1/onboarding", { name: "Late", organizationName: "Late" }, withAuth()),
      );
      expect(answer.status).toBe(409);
      expectFail(answer.json, "ONBOARDING_DONE");
      expect((await db.select().from(user).where(eq(user.id, person.id)))[0]?.name).toBe("Held");
    },
  },
  "POST /api/v1/edit-requests": {
    // A request reads its board by the link's token and writes the notifications alone: a held
    // board keeps it waiting on nothing.
    name: "a request to change a board beside its held row waits on nothing",
    run: async () => {
      const { org } = await signInMember("viewer");
      const [project] = await db
        .insert(projects)
        .values({ organizationId: org.id, name: "Pomelo", logoColor: "#ff7a45" })
        .returning({ id: projects.id });
      const token = "e".repeat(32);
      const [board] = await db
        .insert(boards)
        .values({
          organizationId: org.id,
          projectId: project?.id as string,
          name: "Maquettes app",
          publicToken: token,
        })
        .returning({ id: boards.id });
      const answer = await whileLocked(
        (tx) => tx`select id from board where id = ${board?.id as string} for update`,
        () => POST(app, "/api/v1/edit-requests", { token }, withAuth()),
        { waiters: 0 },
      );
      expect(answer.status).toBe(200);
    },
  },
} satisfies Record<WriteRouteOf<"access">, Case>;
