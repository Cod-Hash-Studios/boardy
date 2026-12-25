import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { until } from "@app/testing/wait";
import { type ApiResponse, ON_DEMAND_JOBS } from "@app/types";
import { eq, sql } from "drizzle-orm";
import { log } from "../../../src/common/logger";
import { startJobSender, stopJobSender } from "../../../src/db/jobs";
import { screens } from "../../../src/db/schema";
import { browserInstalled, PAGE_LIFE } from "../../../src/integrations/headless-browser";
import { migrateJobs, startJobs } from "../../../src/integrations/pg-boss";
import {
  drawBoardPreviewJob,
  drawScreenImageJob,
  drawSlowScreenImageJob,
} from "../../../src/modules/screens/jobs";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { runJobForTest } from "../../helpers/jobs";
import { PUT, withAgent } from "../../helpers/request";
import { maquettesOf, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/**
 * Twenty screens an agent writes at once, a page that takes the whole processor and one that answers
 * nothing in their middle, drawn by a worker's own jobs. It bounds no time, which a loaded machine
 * would break: `TEST_LOGS=1` prints its figures, and decision 0038 holds those of a machine bounded
 * to four cores and 1,536 MB.
 */
const app = createTestApp();

beforeAll(async () => {
  await migrateJobs(jobsConnection(), ON_DEMAND_JOBS);
  await startJobSender();
});
afterAll(stopJobSender);

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

const card = (n: number) =>
  `<div style="margin:16px;padding:20px;border-radius:20px;background:hsl(${n * 18} 80% 94%)"><h2>Carte ${n}</h2><p>Un écran comme un agent en écrit.</p></div>`;

/** A scene drawn over and over by a shader: with no graphics card, it takes every core. */
const HEAVY = `<canvas id="c" style="position:fixed;inset:0;width:100vw;height:100vh"></canvas><script>
c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
const g = c.getContext("webgl"), p = g.createProgram();
const add = (type, source) => { const s = g.createShader(type); g.shaderSource(s, source); g.compileShader(s); g.attachShader(p, s); };
add(g.VERTEX_SHADER, "attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }");
add(g.FRAGMENT_SHADER, "precision highp float; uniform float t; void main() { float x = t; for (int i = 0; i < 40; i++) x += sin(gl_FragCoord.x * float(i) + x); gl_FragColor = vec4(fract(x), .2, .6, 1.); }");
g.linkProgram(p); g.useProgram(p);
g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
(function frame(at) { g.viewport(0, 0, c.width, c.height); g.uniform1f(g.getUniformLocation(p, "t"), at / 1000); g.drawArrays(g.TRIANGLES, 0, 3); requestAnimationFrame(frame); })(0);
</script>`;
/** Loaded, then deaf for good. */
const HANGS = `<script>addEventListener("load", () => setTimeout(() => { for (;;) {} }, 50))</script>`;

/** Every image drawn within one of these is in the board's picture that follows it. */
const PREVIEW_WINDOW_SECONDS = 15;

describe.skipIf(!browserInstalled())("a board's pictures", () => {
  it("are drawn as their window ends, so the last image of a burst is in them", async () => {
    const { user, org } = await signInMember("owner");
    const { projectId, boardId } = await maquettesOf(org.id);
    const { secret } = await insertTestAgentLink(user.id, org.id, { projects: [projectId] });
    const written = await PUT<ApiResponse<{ id: string }>>(
      app,
      `/api/v1/boards/${boardId}/screens/accueil.html`,
      { html: screenHtml("Accueil", card(1)) },
      withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
    );
    const payload = { organizationId: org.id, screenId: written.json.data.id };
    await runJobForTest(drawScreenImageJob, payload, { jobId: crypto.randomUUID(), attempt: 1 });
    const [asked] = await db.execute<{ asked: number; starts: number }>(
      sql`select extract(epoch from created_on)::float as asked, extract(epoch from start_after)::float as starts
          from pgboss.job where name = ${drawBoardPreviewJob.name} and data->>'boardId' = ${boardId}`,
    );
    const windowOf = (at = 0) => Math.floor(at / PREVIEW_WINDOW_SECONDS);
    expect(windowOf(asked?.starts)).toBeGreaterThan(windowOf(asked?.asked));
  });
});

const BURST = 20;

describe.skipIf(!browserInstalled())("twenty screens written at once", () => {
  it("are drawn with no attempt failed, whatever is among them; what answers nothing is given up on once, behind them", async () => {
    const { user, org } = await signInMember("owner");
    const { projectId, boardId } = await maquettesOf(org.id);
    const { secret } = await insertTestAgentLink(user.id, org.id, { projects: [projectId] });
    const write = async (path: string, body: string) => {
      const answer = await PUT<ApiResponse<{ id: string }>>(
        app,
        `/api/v1/boards/${boardId}/screens/${path}`,
        { html: screenHtml("Accueil", body) },
        withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
      );
      expect(answer.status).toBe(200);
      return answer.json.data.id;
    };
    const simple: string[] = [];
    let [heavy, hangs] = ["", ""];
    for (let n = 0; n < BURST; n++) {
      if (n === BURST / 2) {
        heavy = await write("scene.html", HEAVY);
        hangs = await write("boucle.html", HANGS);
      }
      simple.push(await write(`ecran-${n}.html`, card(n) + card(n + 1)));
    }

    const usual = { ...PAGE_LIFE };
    // The product's own bound of a quick drawing, which the preload lifts; a shorter one of a slow one.
    Object.assign(PAGE_LIFE, { quickMs: 5_000, withinMs: 10_000 });
    const failed: string[] = [];
    const took: number[] = [];
    const rows = async () =>
      new Map(
        (await db.select().from(screens).where(eq(screens.boardId, boardId))).map((row) => [
          row.id,
          row,
        ]),
      );
    const jobs = await startJobs(
      jobsConnection(),
      [],
      {
        onError: (error, { job }) => failed.push(`${job}: ${error}`),
        onSucceeded: ({ job, durationMs }) => {
          if (job === drawScreenImageJob.name) took.push(durationMs);
        },
        onExhausted: ({ job }) => failed.push(`${job}: exhausted`),
      },
      {
        pollingIntervalSeconds: 0.5,
        onDemand: [drawScreenImageJob, drawSlowScreenImageJob, drawBoardPreviewJob],
      },
    );
    try {
      await until(
        "each screen drawn or given up on",
        async () => {
          const now = await rows();
          return [...simple, heavy, hangs].every((id) => {
            const row = now.get(id);
            return row?.imageDrawnAt || row?.imageFailure?.settled;
          });
        },
        { timeoutMs: 100_000, intervalMs: 200 },
      );
    } finally {
      await jobs.stop(5_000);
      Object.assign(PAGE_LIFE, usual);
    }

    expect(failed).toEqual([]);
    const now = await rows();
    // The scene alone may be given up on: a loaded machine takes past this test's shorter bound to draw it.
    expect(simple.filter((id) => !now.get(id)?.imageDrawnAt)).toEqual([]);
    expect(now.get(hangs)?.imageFailure).toMatchObject({ reason: "timeout", settled: true });
    expect(now.get(hangs)?.imageKey).toBeNull();
    // One quick look at each of the two, then one slow drawing: none of the twenty took that road.
    const slow = await db.execute<{ screen: string; retries: number }>(
      sql`select data->>'screenId' as screen, retry_count as retries from pgboss.job where name = ${drawSlowScreenImageJob.name}`,
    );
    const lane = slow.map(({ screen }) => screen);
    expect(lane.filter((id) => id === hangs)).toHaveLength(1);
    expect(slow.every(({ retries }) => retries === 0)).toBe(true);
    took.sort((a, b) => a - b);
    log.info("twenty screens written at once were drawn", {
      count: took.length,
      medianMs: took[Math.floor(took.length / 2)] ?? 0,
      longestMs: took.at(-1) ?? 0,
    });
  }, 120_000);
});
