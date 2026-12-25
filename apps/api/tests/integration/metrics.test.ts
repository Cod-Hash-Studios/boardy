import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import { createApp } from "../../src/app";
import { reportError } from "../../src/common/observability";
import { resetDb } from "../helpers/db";

/** Without the token it answers as an unserved path, whatever the method, so a probe cannot tell it exists. */
const TOKEN = "metrics-test-token-0000000000000000000000";
const withToken = createApp({ logger: false, monitorToken: TOKEN });
const withoutToken = createApp({ logger: false, monitorToken: null });

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "PROPFIND"];

/** Everything a client can see, minus the request id. */
async function answerOf(app: typeof withToken, method: string, headers: Record<string, string>) {
  const response = await app.request("http://localhost/internal/metrics", { method, headers });
  const text = await response.text();
  const body = text === "" ? null : (JSON.parse(text) as { code?: string; status?: number });
  const shown = [...response.headers.entries()]
    .filter(([name]) => name !== "x-request-id")
    .sort(([a], [b]) => a.localeCompare(b));
  return { status: response.status, headers: shown, code: body?.code ?? null };
}

beforeEach(resetDb);

const spies: { mockRestore: () => void }[] = [];
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

async function metrics() {
  const response = await withToken.request("http://localhost/internal/metrics", {
    headers: { "x-monitor-token": TOKEN },
  });
  expect(response.status).toBe(200);
  return (await response.json()) as {
    status: string;
    version: string;
    uptimeSeconds: number;
    database: { connected: boolean };
    memory: { rssMb: number; heapUsedMb: number };
    eventLoopLagMs: number;
    errors: { last15min: number; lastErrorAt: string | null };
    requests: { last15min: number; status5xx: number; p95Ms: number | null };
  };
}

describe("GET /internal/metrics", () => {
  const refusals: [string, Record<string, string>][] = [
    ["no token", {}],
    ["a wrong token of the same length", { "x-monitor-token": "x".repeat(TOKEN.length) }],
    ["a token of another length", { "x-monitor-token": `${TOKEN}0` }],
    ["the token in another header", { authorization: `Bearer ${TOKEN}x` }],
  ];

  for (const method of METHODS) {
    for (const [what, headers] of refusals) {
      it(`answers ${method} with ${what} as the API answers a path it does not serve`, async () => {
        const unknown = await answerOf(withoutToken, method, headers);
        expect(unknown.status).toBe(404);
        expect(await answerOf(withToken, method, headers)).toEqual(unknown);
      });
    }

    it(`answers ${method} with the token 404 when MONITOR_TOKEN is unset`, async () => {
      const answer = await answerOf(withoutToken, method, { "x-monitor-token": TOKEN });
      expect(answer.status).toBe(404);
      expect(answer.headers.some(([name]) => name === "allow")).toBe(false);
    });
  }

  it("answers another method than GET with the token as a path it does not serve", async () => {
    const headers = { "x-monitor-token": TOKEN };
    expect(await answerOf(withToken, "POST", headers)).toEqual(
      await answerOf(withoutToken, "POST", headers),
    );
  });

  it("answers the metrics the monitor reads with the token", async () => {
    const body = await metrics();
    expect(body.status).toBe("ok");
    expect(body.version).toBe("unknown");
    expect(body.database).toEqual({ connected: true });
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    // The heap depends on the last collection, so only its shape is checked.
    for (const mb of [body.memory.rssMb, body.memory.heapUsedMb]) {
      expect(Number.isFinite(mb)).toBe(true);
      expect(mb).toBeGreaterThanOrEqual(0);
    }
    expect(typeof body.eventLoopLagMs).toBe("number");
  });

  it("counts an error reported in the last 15 minutes", async () => {
    spies.push(spyOn(console, "error").mockImplementation(() => undefined));
    const before = (await metrics()).errors.last15min;
    reportError("a fault for the metrics test", new Error("planted"));
    const after = await metrics();
    expect(after.errors.last15min).toBe(before + 1);
    expect(after.errors.lastErrorAt).not.toBeNull();
  });

  it("counts the requests its access line wrote, their 5xx, and not the probes or its own reads", async () => {
    spies.push(spyOn(console, "log").mockImplementation(() => undefined));
    spies.push(spyOn(console, "warn").mockImplementation(() => undefined));
    const logged = createApp({ monitorToken: TOKEN });
    const read = async () =>
      (await (
        await logged.request("http://localhost/internal/metrics", {
          headers: { "x-monitor-token": TOKEN },
        })
      ).json()) as Awaited<ReturnType<typeof metrics>>;
    const before = (await read()).requests;
    await logged.request("http://localhost/health");
    await logged.request("http://localhost/api/v1/nothing-here");
    const after = (await read()).requests;
    expect(after.last15min).toBe(before.last15min + 1);
    expect(after.status5xx).toBe(before.status5xx);
    expect(after.p95Ms).not.toBeNull();
  });

  it("reads a loop blocked 200 ms above 100 ms of lag", async () => {
    // The sampler's first tick sets its baseline, so a block before it is not seen.
    await until("the event loop to be sampled", async () => (await metrics()).eventLoopLagMs > 0);
    Bun.sleepSync(200);
    await until("the blocked loop's lag to be read", async () => {
      return (await metrics()).eventLoopLagMs > 100;
    });
  });
});
