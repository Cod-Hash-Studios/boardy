import { describe, expect, it } from "bun:test";
import { parseServerEnv } from "@/config/env";
import { answerStats, servesStats } from "@/lib/monitor-stats";
import { answerFetch } from "./helpers/fetch";

const KEY = "web-monitor-stats-test-key-0000000000000";
const env = parseServerEnv({ API_URL: "http://api.internal:3001", MONITOR_STATS_KEY: KEY });

const request = (method: string, headers: Record<string, string>, path = "/internal/stats") =>
  new Request(`https://app.example${path}`, { method, headers });

function upstream(answer: () => Response) {
  const sent: { url: string; headers: Headers }[] = [];
  answerFetch(async (input, init) => {
    sent.push({ url: String(input), headers: new Headers(init?.headers) });
    return answer();
  });
  return sent;
}

const FIGURES = {
  window: { hours: 3, from: "2026-11-22T09:00:00.000Z", to: "2026-11-22T12:00:00.000Z" },
  metrics: { signups: 2, active_users: 5, activated: 1 },
};

describe("the web's /internal/stats", () => {
  for (const method of ["GET", "HEAD", "POST", "DELETE", "OPTIONS"]) {
    it(`answers ${method} without the key as a path it does not serve, sending nothing`, async () => {
      const sent = upstream(() => Response.json(FIGURES));
      for (const headers of [
        {},
        { "x-monitor-key": "x".repeat(KEY.length) },
        { "x-monitor-key": `${KEY}0` },
        { authorization: `Bearer ${KEY}` },
      ] as Record<string, string>[]) {
        expect(await answerStats(request(method, headers), env)).toBeNull();
      }
      expect(sent).toEqual([]);
    });
  }

  it("answers as a path it does not serve when MONITOR_STATS_KEY is unset", async () => {
    const unset = parseServerEnv({ API_URL: "http://api.internal:3001" });
    expect(await answerStats(request("GET", { "x-monitor-key": KEY }), unset)).toBeNull();
  });

  it("relays the window alone and the key alone, and answers the API's figures", async () => {
    const sent = upstream(() => Response.json(FIGURES));
    const answer = await answerStats(
      request(
        "GET",
        {
          "x-monitor-key": KEY,
          authorization: `Bearer ${KEY}`,
          cookie: "app.session_token=secret",
          "x-forwarded-for": "203.0.113.9",
        },
        "/internal/stats?window_hours=3&other=1",
      ),
      env,
    );
    if (!answer) throw new Error("no figures relayed");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(await answer.json()).toEqual(FIGURES);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("http://api.internal:3001/internal/stats?window_hours=3");
    expect([...(sent[0]?.headers.entries() ?? [])]).toEqual([["x-monitor-key", KEY]]);
  });

  it("names no window when the monitor names none, and relays the API's refusal as it came", async () => {
    const refusal = { status: 400, code: "VALIDATION_ERROR" };
    const sent = upstream(() => Response.json(refusal, { status: 400 }));
    const answer = await answerStats(request("GET", { "x-monitor-key": KEY }), env);
    if (!answer) throw new Error("no answer relayed");
    expect(sent[0]?.url).toBe("http://api.internal:3001/internal/stats");
    expect(answer.status).toBe(400);
    expect(await answer.json()).toEqual(refusal);
  });

  it("answers 502 when the API does not answer, or answers past the bound or no JSON", async () => {
    for (const answer of [
      () => {
        throw new TypeError("fetch failed");
      },
      () =>
        new Response("x".repeat(128 * 1024), { headers: { "content-type": "application/json" } }),
      () => new Response("<html>", { status: 502 }),
      () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example" } }),
    ]) {
      upstream(answer);
      const relayed = await answerStats(request("GET", { "x-monitor-key": KEY }), env);
      if (!relayed) throw new Error("no answer relayed");
      expect(relayed.status).toBe(502);
      expect(((await relayed.json()) as { code: string }).code).toBe("BAD_GATEWAY");
    }
  });

  it("lets the proxy route the monitor' read alone to the route, any other request as a page path", () => {
    const key = { "x-monitor-key": KEY };
    expect(servesStats(request("GET", key), env)).toBe(true);
    expect(servesStats(request("GET", key, "/internal/stats?window_hours=24"), env)).toBe(true);
    for (const path of ["/internal/statsx", "/internal/stats/api", "/fr/internal/stats"])
      expect(servesStats(request("GET", key, path), env)).toBe(false);
    expect(servesStats(request("POST", key), env)).toBe(false);
    expect(servesStats(request("GET", {}), env)).toBe(false);
    expect(servesStats(request("GET", key), parseServerEnv({}))).toBe(false);
  });
});
