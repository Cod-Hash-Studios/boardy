import { describe, expect, it } from "bun:test";
import { RELAY_MAX_BYTES, relayFaults } from "@/lib/fault-relay";
import { answerFetch } from "./helpers/fetch";

/** The page connects only to its own origin (`connect-src 'self'`), so a route of ours relays to the tracker. */
const DSN = "https://publickey@o1.ingest.de.sentry.io/42";
const INGEST = "https://o1.ingest.de.sentry.io/api/42/envelope/";

function envelope(dsn: string, event: object = { message: "boom" }): string {
  return [
    JSON.stringify({ event_id: "9ec79c33ec9942ab8353589fcb2e04dc", dsn }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n");
}

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("https://app.example/api/faults", {
    method: "POST",
    body,
    headers: { "content-type": "text/plain;charset=UTF-8", ...headers },
  });

function vendor(
  answer: (init?: RequestInit) => Promise<Response> = async () => new Response("{}"),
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

describe("the fault relay", () => {
  it("sends our project's envelope on, with no cookie and no header of the browser's but its content type", async () => {
    const sent = vendor(
      async () =>
        new Response('{"id":"9ec7"}', {
          status: 200,
          headers: { "x-sentry-rate-limits": "60:error:key", "set-cookie": "vendor=1" },
        }),
    );
    const body = envelope(DSN);
    const answer = await relayFaults(
      post(body, {
        cookie: "__Secure-app.session_token=Qxsession0123456789",
        authorization: "Bearer Qxbearer0123456789",
        "x-forwarded-for": "203.0.113.7",
        "user-agent": "Mozilla/5.0",
        referer: "https://app.example/fr/admin/users?search=Jean",
      }),
      { dsn: DSN },
    );
    expect(answer?.status).toBe(200);
    expect(answer?.headers.get("x-sentry-rate-limits")).toBe("60:error:key");
    expect(answer?.headers.get("set-cookie")).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(INGEST);
    expect([...(sent[0]?.headers.keys() ?? [])]).toEqual(["content-type"]);
    expect(sent[0]?.body).toBe(body);
  });

  it("refuses an envelope for another project, another key or another host, sending nothing", async () => {
    const sent = vendor();
    for (const foreign of [
      "https://publickey@o1.ingest.de.sentry.io/43",
      "https://otherkey@o1.ingest.de.sentry.io/42",
      "https://publickey@attacker.example/42",
      "http://publickey@o1.ingest.de.sentry.io/42",
      "https://publickey@o1.ingest.de.sentry.io/42/../43",
    ]) {
      const answer = await relayFaults(post(envelope(foreign)), { dsn: DSN });
      expect(answer?.status).toBe(400);
    }
    expect(sent).toEqual([]);
  });

  it("refuses what is no envelope, sending nothing", async () => {
    const sent = vendor();
    for (const body of ["", "not json", "[1]\n{}", JSON.stringify({ event_id: "x" })]) {
      expect((await relayFaults(post(body), { dsn: DSN }))?.status).toBe(400);
    }
    expect(sent).toEqual([]);
  });

  it("refuses a body past its bound, sending nothing", async () => {
    const sent = vendor();
    const body = envelope(DSN, { message: "x".repeat(RELAY_MAX_BYTES) });
    expect((await relayFaults(post(body), { dsn: DSN }))?.status).toBe(413);
    expect(sent).toEqual([]);
  });

  it("answers 504 when the tracker does not answer within its deadline", async () => {
    vendor(
      (init) =>
        new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        ),
    );
    const answer = await relayFaults(post(envelope(DSN)), { dsn: DSN, timeoutMs: 20 });
    expect(answer?.status).toBe(504);
  });

  it("answers as a path the web does not serve while no DSN is set", async () => {
    const sent = vendor();
    expect(await relayFaults(post(envelope(DSN)), { dsn: undefined })).toBeNull();
    expect(sent).toEqual([]);
  });
});
