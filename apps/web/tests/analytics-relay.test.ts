import { describe, expect, it } from "bun:test";
import { RELAY_MAX_BYTES, relayAnalytics } from "@/lib/analytics/relay";
import { answerFetch } from "./helpers/fetch";

/** The page connects only to its own origin (`connect-src 'self'`), so a route of ours relays to PostHog. */
const KEY = "phc_our_project_key";
const HOST = "https://eu.i.posthog.com";

function batch(
  key: string,
  events: object[] = [{ event: "$pageview", properties: { token: key } }],
) {
  return JSON.stringify({ api_key: key, batch: events });
}

const post = (body: BodyInit, path = ["e"], headers: Record<string, string> = {}) =>
  new Request(`https://app.example/api/usage/${path.join("/")}/?ver=1.451.2&_=1`, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
  });

function vendor(
  answer: (init?: RequestInit) => Promise<Response> = async () => Response.json({ status: 1 }),
) {
  const sent: { url: string; headers: Headers; body: string }[] = [];
  answerFetch(async (input, init) => {
    sent.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: await new Response(init?.body).text(),
    });
    return answer(init);
  });
  return sent;
}

const settings = { key: KEY, host: HOST };

describe("the analytics relay", () => {
  it("sends our project's events on, with no cookie, no query and no header of the browser's but its content type", async () => {
    const sent = vendor(
      async () => new Response('{"status":1}', { headers: { "set-cookie": "vendor=1" } }),
    );
    const body = batch(KEY);
    const answer = await relayAnalytics(
      post(body, ["e"], {
        cookie: "__Secure-app.session_token=Qxsession0123456789; consent=granted.1.1",
        authorization: "Bearer Qxbearer0123456789",
        "x-forwarded-for": "203.0.113.7",
        "user-agent": "Mozilla/5.0",
        referer: "https://app.example/fr/admin/users?search=Jean",
      }),
      ["e"],
      settings,
    );
    expect(answer?.status).toBe(200);
    expect(answer?.headers.get("set-cookie")).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(`${HOST}/e/`);
    expect([...(sent[0]?.headers.keys() ?? [])]).toEqual(["content-type"]);
    expect(sent[0]?.body).toBe(body);
  });

  it("refuses another project's events, or a batch mixing one in, sending nothing", async () => {
    const sent = vendor();
    for (const body of [
      batch("phc_another"),
      JSON.stringify({
        api_key: KEY,
        batch: [{ event: "x", properties: { token: "phc_another" } }],
      }),
      JSON.stringify({ api_key: KEY, batch: [{ event: "x", properties: {} }] }),
      JSON.stringify({ api_key: KEY, batch: [] }),
    ]) {
      expect((await relayAnalytics(post(body), ["e"], settings))?.status).toBe(400);
    }
    expect(sent).toEqual([]);
  });

  it("refuses what is no batch of events, a compressed body and a path it does not relay, sending nothing", async () => {
    const sent = vendor();
    for (const body of ["", "not json", "[1]", JSON.stringify({ api_key: KEY })]) {
      expect((await relayAnalytics(post(body), ["e"], settings))?.status).toBe(400);
    }
    for (const path of [["decide"], ["flags"], ["e", ".."], ["s"], ["static", "array.js"]]) {
      expect((await relayAnalytics(post(batch(KEY), path), path, settings))?.status).toBe(404);
    }
    expect(sent).toEqual([]);
  });

  it("reads a beacon's batch, which the SDK sends in base64 whatever its settings, and sends it on as JSON", async () => {
    // posthog-js always sends a `sendBeacon` batch in base64 (`?compression=base64`), and Web Vitals use it.
    const sent = vendor();
    const json = batch(KEY, [{ event: "web_vital_measured", properties: { token: KEY } }]);
    const beacon = new Request("https://app.example/api/usage/e?compression=base64", {
      method: "POST",
      body: btoa(json),
      headers: { "content-type": "text/plain;charset=UTF-8" },
    });
    expect((await relayAnalytics(beacon, ["e"], settings))?.status).toBe(200);
    expect(sent.map(({ url, headers, body }) => [url, headers.get("content-type"), body])).toEqual([
      [`${HOST}/e/`, "application/json", json],
    ]);
    for (const body of [btoa(batch("phc_another_project")), "%%%"]) {
      const refused = new Request("https://app.example/api/usage/e?compression=base64", {
        method: "POST",
        body,
      });
      expect((await relayAnalytics(refused, ["e"], settings))?.status).toBe(400);
    }
    expect(sent).toHaveLength(1);
  });

  it("refuses a body past its bound, sending nothing", async () => {
    const sent = vendor();
    const body = batch(KEY, [{ event: "x".repeat(RELAY_MAX_BYTES), properties: { token: KEY } }]);
    expect((await relayAnalytics(post(body), ["e"], settings))?.status).toBe(413);
    expect(sent).toEqual([]);
  });

  it("answers 504 when PostHog does not answer within its deadline", async () => {
    vendor(
      (init) =>
        new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        ),
    );
    const answer = await relayAnalytics(post(batch(KEY)), ["e"], { ...settings, timeoutMs: 20 });
    expect(answer?.status).toBe(504);
  });

  it("answers as a path the web does not serve while no key was built in", async () => {
    const sent = vendor();
    expect(
      await relayAnalytics(post(batch(KEY)), ["e"], { key: undefined, host: HOST }),
    ).toBeNull();
    expect(sent).toEqual([]);
  });
});
