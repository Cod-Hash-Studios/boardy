import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { eq } from "drizzle-orm";
import { boards, member, projects, starts, user } from "../../../src/db/schema";
import { expectFail } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { DELETE, PATCH, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `start` beside a connection holding its row, or the typecheck refuses. */

const app = createTestApp();

/** An owner signed in, their start at its first step. */
async function begun() {
  const { user: person, org } = await signInMember("owner");
  const [project] = await db
    .insert(projects)
    .values({ organizationId: org.id, name: "Bakery", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  const [board] = await db
    .insert(boards)
    .values({ organizationId: org.id, projectId: project?.id as string, name: "Bakery" })
    .returning({ id: boards.id });
  await db.insert(starts).values({
    userId: person.id,
    organizationId: org.id,
    boardId: board?.id as string,
    words: "A bakery",
  });
  return person;
}

const startOf = async (userId: string) =>
  (await db.select().from(starts).where(eq(starts.userId, userId)))[0];

export const START_CASES = {
  "POST /api/v1/start": {
    name: "a start beside an onboarding that finished first answers 409 and makes nothing",
    run: async () => {
      const { user: person } = await signInMember("owner");
      await db.delete(member).where(eq(member.userId, person.id));
      const answer = await beside(
        (tx) => tx`update "user" set name = 'Held', onboarded_at = now() where id = ${person.id}`,
        () => POST(app, "/api/v1/start", { words: "A bakery", name: "Late" }, withAuth()),
      );
      expect(answer.status).toBe(409);
      expect((await db.select().from(user).where(eq(user.id, person.id)))[0]?.name).toBe("Held");
      expect(await startOf(person.id)).toBeUndefined();
    },
  },
  "POST /api/v1/start/again": {
    name: "another start beside the end of the last one takes its place and goes on",
    run: async () => {
      const person = await begun();
      const answer = await beside(
        (tx) => tx`update start set ended_at = now() where user_id = ${person.id}`,
        () => POST(app, "/api/v1/start/again", { words: "A poster" }, withAuth()),
      );
      expect(answer.status).toBe(201);
      expect(await startOf(person.id)).toMatchObject({
        words: "A poster",
        step: "references",
        endedAt: null,
      });
      expect((await db.select().from(boards)).length).toBe(2);
    },
  },
  "PATCH /api/v1/start": {
    name: "a change beside the end of the start answers 404 and does not bring it back",
    run: async () => {
      const person = await begun();
      const answer = await beside(
        (tx) => tx`update start set ended_at = now() where user_id = ${person.id}`,
        () => PATCH(app, "/api/v1/start", { step: "agent" }, withAuth()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "START_NOT_FOUND");
      expect((await startOf(person.id))?.step).toBe("references");
    },
  },
  "DELETE /api/v1/start": {
    name: "an end beside a change keeps the change and ends the start",
    run: async () => {
      const person = await begun();
      const answer = await beside(
        (tx) => tx`update start set step = 'app' where user_id = ${person.id}`,
        () => DELETE(app, "/api/v1/start", withAuth()),
      );
      expect(answer.status).toBe(204);
      expect(await startOf(person.id)).toMatchObject({ step: "app", endedAt: expect.any(Date) });
    },
  },
} satisfies Record<WriteRouteOf<"start">, Case>;
