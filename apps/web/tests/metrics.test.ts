import { describe, expect, it, spyOn } from "bun:test";
import { parseServerEnv } from "@/config/env";
import { onRequestError } from "@/instrumentation";
import { answerMetrics, servesMetrics } from "@/lib/metrics";
import { answerFetch } from "./helpers/fetch";

const TOKEN = "web-metrics-test-token-000000000000000000";
const env = parseServerEnv({
  API_URL: "http://api.internal:3001",
  WORKER_URL: "http://worker.internal:3001",
  MONITOR_TOKEN: TOKEN,
  RELEASE: "f3128de",
});

const request = (method: string, headers: Record<string, string>, path = "/internal/metrics") =>
  new Request(`https://app.example${path}`, { method, headers });

function upstream(answer: () => Response) {
  const sent: { url: string; headers: Headers }[] = [];
  answerFetch(async (input, init) => {
    sent.push({ url: String(input), headers: new Headers(init?.headers) });
    return answer();
  });
  return sent;
}

describe("the web's /internal/metrics", () => {
  for (const service of [undefined, "api", "worker"]) {
    for (const method of ["GET", "HEAD", "POST", "DELETE", "OPTIONS"]) {
      it(`answers ${method} on ${service ?? "the web"} as a path it does not serve, sending nothing`, async () => {
        const sent = upstream(() => Response.json({ status: "ok" }));
        for (const headers of [
          {},
          { "x-monitor-token": "x".repeat(TOKEN.length) },
          { "x-monitor-token": `${TOKEN}0` },
        ] as Record<string, string>[]) {
          expect(await answerMetrics(request(method, headers), env, service)).toBeNull();
        }
        expect(sent).toEqual([]);
      });
    }
  }

  it("answers as a path it does not serve when MONITOR_TOKEN is unset", async () => {
    const unset = parseServerEnv({ API_URL: "http://api.internal:3001" });
    expect(await answerMetrics(request("GET", { "x-monitor-token": TOKEN }), unset)).toBeNull();
  });

  it("answers as a path it does not serve for a service it does not relay", async () => {
    const sent = upstream(() => Response.json({ status: "ok" }));
    expect(await answerMetrics(request("GET", { "x-monitor-token": TOKEN }), env, "db")).toBeNull();
    expect(sent).toEqual([]);
  });

  it("answers its own metrics with the token", async () => {
    const answer = await answerMetrics(request("GET", { "x-monitor-token": TOKEN }), env);
    if (!answer) throw new Error("no metrics answered");
    expect(answer.status).toBe(200);
    const body = (await answer.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "ok", version: "f3128de" });
    expect(typeof body.eventLoopLagMs).toBe("number");
  });

  it("counts an error Next reported through the request hook", async () => {
    spyOn(console, "error").mockImplementation(() => {});
    const errors = async () => {
      const answer = await answerMetrics(request("GET", { "x-monitor-token": TOKEN }), env);
      if (!answer) throw new Error("no metrics answered");
      return ((await answer.json()) as { errors: { last15min: number } }).errors.last15min;
    };
    const before = await errors();
    await onRequestError(
      new Error("boom"),
      { path: "/fr", method: "GET", headers: {} },
      {
        routerKind: "App Router",
        routePath: "/[locale]",
        routeType: "render",
        revalidateReason: undefined,
      },
    );
    expect(await errors()).toBe(before + 1);
  });

  it("relays the API's and the worker's metrics forwarding no cookie, no header but the token", async () => {
    for (const [service, origin] of [
      ["api", "http://api.internal:3001"],
      ["worker", "http://worker.internal:3001"],
    ] as const) {
      const sent = upstream(() => Response.json({ status: "ok", version: "f3128de" }));
      const answer = await answerMetrics(
        request("GET", {
          "x-monitor-token": TOKEN,
          authorization: `Bearer ${TOKEN}`,
          cookie: "app.session_token=secret",
          "x-forwarded-for": "203.0.113.9",
        }),
        env,
        service,
      );
      if (!answer) throw new Error("no metrics relayed");
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ status: "ok", version: "f3128de" });
      expect(sent).toHaveLength(1);
      expect(sent[0]?.url).toBe(`${origin}/internal/metrics`);
      expect([...(sent[0]?.headers.entries() ?? [])]).toEqual([["x-monitor-token", TOKEN]]);
    }
  });

  // the monitor reaches neither the private network nor the worker's `/health/jobs`, only this relay.
  it("relays the worker's degraded status with its overdue jobs, and the API's requests, whole", async () => {
    const bodies = {
      worker: {
        status: "degraded",
        overdue: ["cleanup"],
        queue: { depth: 2, oldestAgeSeconds: 9 },
      },
      api: { status: "ok", requests: { last15min: 12, status5xx: 1, p95Ms: 250 } },
    } as const;
    for (const service of ["worker", "api"] as const) {
      upstream(() => Response.json(bodies[service]));
      const answer = await answerMetrics(
        request("GET", { "x-monitor-token": TOKEN }),
        env,
        service,
      );
      expect(await answer?.json()).toEqual(bodies[service]);
    }
  });

  it("reports the service down when it does not answer, or answers no metrics", async () => {
    for (const answer of [
      () => {
        throw new TypeError("fetch failed");
      },
      () => new Response("Not found", { status: 404 }),
      () =>
        new Response("x".repeat(128 * 1024), { headers: { "content-type": "application/json" } }),
    ]) {
      upstream(answer);
      const relayed = await answerMetrics(request("GET", { "x-monitor-token": TOKEN }), env, "api");
      if (!relayed) throw new Error("no metrics relayed");
      expect(relayed.status).toBe(200);
      expect(await relayed.json()).toEqual({ status: "down" });
    }
  });

  it("lets the proxy route the monitor' read alone to the metrics, any other request as a page path", () => {
    const token = { "x-monitor-token": TOKEN };
    for (const path of ["/internal/metrics", "/internal/metrics/api", "/internal/metrics/worker"])
      expect(servesMetrics(request("GET", token, path), env)).toBe(true);
    for (const path of ["/internal/metricsx", "/internal/metrics/api/x", "/fr/internal/metrics"])
      expect(servesMetrics(request("GET", token, path), env)).toBe(false);
    expect(servesMetrics(request("POST", token), env)).toBe(false);
    expect(servesMetrics(request("GET", {}), env)).toBe(false);
    expect(servesMetrics(request("GET", token), parseServerEnv({}))).toBe(false);
  });
});
