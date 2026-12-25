import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { projects } from "../../../src/db/schema";
import { expectFail } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { DELETE, PATCH, POST, PUT, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `projects` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** An owner signed in, a project of theirs. */
async function pomelo() {
  const { user: owner, org } = await signInMember("owner");
  const [row] = await db
    .insert(projects)
    .values({
      organizationId: org.id,
      name: "Pomelo",
      logoColor: "#ff7a45",
      createdByUserId: owner.id,
    })
    .returning({ id: projects.id });
  if (!row) throw new Error("no project");
  return { projectId: row.id };
}

export const PROJECTS_CASES = {
  "POST /api/v1/projects": {
    name: "two projects of one name made at once are two projects",
    run: async () => {
      await signInMember("owner");
      const body = { name: "Pomelo", logo: { color: "#ff7a45" } };
      const [first, second] = await Promise.all([
        POST(app, "/api/v1/projects", body, withAuth()),
        POST(app, "/api/v1/projects", body, withAuth()),
      ]);
      expect([first.status, second.status]).toEqual([201, 201]);
    },
  },
  "PATCH /api/v1/projects/{id}": {
    name: "a rename beside a rename that took the revision first answers 412",
    run: async () => {
      const { projectId } = await pomelo();
      const answer = await beside(
        (tx) => tx`update project set revision = revision + 1 where id = ${projectId}`,
        () =>
          PATCH(
            app,
            `/api/v1/projects/${projectId}`,
            { name: "Pomelo 2" },
            withAuth({ headers: { "if-match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
    },
  },
  "DELETE /api/v1/projects/{id}": {
    name: "a deletion beside a deletion that archived it first answers 404",
    run: async () => {
      const { projectId } = await pomelo();
      const answer = await beside(
        (tx) => tx`update project set archived_at = now() where id = ${projectId}`,
        () => DELETE(app, `/api/v1/projects/${projectId}`, withAuth()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "PROJECT_NOT_FOUND");
    },
  },
  "PUT /api/v1/projects/{id}/rules": {
    name: "rules written beside others from the same reading answer 412, nothing overwritten",
    run: async () => {
      const { projectId } = await pomelo();
      const base = new Bun.CryptoHasher("sha256").update("- A").digest("hex");
      await db.update(projects).set({ rules: "- A" });
      const answer = await beside(
        (tx) => tx`update project set rules = '- B' where id = ${projectId}`,
        () =>
          PUT(
            app,
            `/api/v1/projects/${projectId}/rules`,
            { text: "- C", base },
            withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
          ),
      );
      expect(answer.status).toBe(412);
      expect((await db.select().from(projects))[0]?.rules).toBe("- B");
    },
  },
} satisfies Record<WriteRouteOf<"projects">, Case>;
