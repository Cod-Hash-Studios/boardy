import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { eq, sql } from "drizzle-orm";
import { env } from "../../../src/config/env";
import { rawRows } from "../../../src/db/returning";
import { aiRuns } from "../../../src/db/schema";
import { JOBS_SCHEMA } from "../../../src/integrations/pg-boss";
import { callbackToken } from "../../../src/modules/ai/runs";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `ai` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** An author signed in to an organization of theirs. */
async function signedInAuthor() {
  const { user: author, org } = await signInMember();
  return { author, org };
}

export const AI_CASES = {
  "POST /api/v1/webhooks/assemblyai": {
    // The callback adopts a job id only while the start had no answer. It
    // waits on the start, finds the run running, and writes nothing.
    name: "a callback beside the start that stores its run's job id leaves that id, and checks the run once",
    run: async () => {
      const { org } = await signedInAuthor();
      const [run] = await db
        .insert(aiRuns)
        .values({
          organizationId: org.id,
          // Any task: the callback never reads it, and only enqueues the check.
          task: "planted.transcribe",
          subjectId: crypto.randomUUID(),
          vendor: "assemblyai",
          endpoint: "assemblyai-eu",
          model: "universal-3-5-pro",
          idempotencyKey: crypto.randomUUID(),
          runSeconds: 3_600,
          deadlineAt: sql`now() + interval '1 minute'`,
          nextCheckAt: sql`now() + interval '1 hour'`,
        })
        .returning();
      const id = run?.id as string;
      const answer = await beside(
        (tx) =>
          tx`update ai_runs set status = 'running', vendor_job_id = 'job_held',
            deadline_at = created_at + make_interval(secs => run_seconds) where id = ${id}`,
        async () =>
          app.request("http://localhost/api/v1/webhooks/assemblyai", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-run-token": callbackToken(env.AI_WEBHOOK_SECRET as string, id),
            },
            // Another job than the one stored: adopted, it would replace it.
            body: JSON.stringify({ transcript_id: "job_other", status: "completed" }),
          }),
      );
      expect(answer.status).toBe(204);
      const [after] = await db.select().from(aiRuns).where(eq(aiRuns.id, id));
      expect(after).toMatchObject({ status: "running", vendorJobId: "job_held" });
      const checks = rawRows<{ n: number }>(
        await db.execute(
          sql`select count(*)::int as n from ${sql.identifier(JOBS_SCHEMA)}.job where name = 'ai.run-check'`,
        ),
      );
      expect(checks[0]?.n).toBe(1);
    },
  },
} satisfies Record<WriteRouteOf<"ai">, Case>;
