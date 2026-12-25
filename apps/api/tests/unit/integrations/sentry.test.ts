import { afterEach, describe, expect, it } from "bun:test";
import { type Peer, startPeer } from "@app/testing/peer";
import { traceHeadersReach } from "@app/testing/trace-headers";
import { continueTrace, startSpan, withScope } from "@sentry/bun";
import { reportError } from "../../../src/common/observability";
import { trackerClient } from "../../../src/integrations/sentry";

/**
 * The client is set on the test's own scope, never initialised for the process, so no other
 * test reports through it.
 */
interface Received {
  path: string;
  /** The envelope's third line. */
  event: Record<string, unknown>;
  raw: string;
}

let peer: Peer | null = null;
afterEach(async () => {
  await peer?.stop();
  peer = null;
});

function vendor(): { origin: string; received: Received[] } {
  const received: Received[] = [];
  peer = startPeer(async (request) => {
    const raw = await request.text();
    // The event has its own envelope. The process's session goes in another.
    const [, header = "{}", payload = "{}"] = raw.split("\n");
    if ((JSON.parse(header) as { type?: string }).type === "event")
      received.push({ path: new URL(request.url).pathname, event: JSON.parse(payload), raw });
    return Response.json({ id: "0" });
  });
  return { origin: peer.origin, received };
}

const settings = (origin: string) => ({
  dsn: `${origin.replace("http://", "http://publickey@")}/42`,
  environment: "staging",
  release: "f3128de",
  sampleRate: 1,
});

/** A report made through `reportError()` while `client` is the scope's, then sent. */
async function reportThrough(
  origin: string,
  report: () => void,
): Promise<ReturnType<typeof trackerClient>> {
  const client = trackerClient(settings(origin));
  withScope((scope) => {
    scope.setClient(client);
    report();
  });
  await client.flush(5_000);
  return client;
}

describe("the error tracker", () => {
  it("sends a job's failure with its name, its environment and its release, to the project of the DSN", async () => {
    const { origin, received } = vendor();
    await reportThrough(origin, () =>
      reportError("job attempt failed", new Error("the archive was refused"), {
        job: "archive-requested",
        jobId: "8d1c",
        attempt: 2,
      }),
    );
    expect(received).toHaveLength(1);
    const [sent] = received;
    expect(sent?.path).toBe("/api/42/envelope/");
    expect(sent?.event).toMatchObject({
      environment: "staging",
      release: "f3128de",
      level: "error",
      tags: { job: "archive-requested", jobId: "8d1c", attempt: 2 },
    });
    expect(sent?.raw).toContain("the archive was refused");
  });

  it("sends no address, no token, no bound parameter and no query a person typed", async () => {
    const { origin, received } = vendor();
    const statement = new Error(
      "Failed query: select * from session where token = $1\nparams: Qxsessiontoken0123456789",
    );
    await reportThrough(origin, () => {
      reportError("unhandled error", statement, { method: "GET", path: "/api/v1/me", status: 500 });
      reportError(
        "GET /fr/admin/users?search=Zqjean%20Zqdupont failed",
        new Error("no account for olive.zq@example.test, Bearer Qxbearertoken0123456789"),
        { requestId: "r-1" },
      );
    });
    expect(received).toHaveLength(2);
    const raw = received.map((sent) => sent.raw).join("\n");
    for (const value of [
      "Qxsessiontoken0123456789",
      "Qxbearertoken0123456789",
      "olive.zq",
      "Zqjean",
      "Zqdupont",
    ])
      expect(raw).not.toContain(value);
    expect(raw).toContain("select * from session");
  });

  it("sends nothing while no DSN made a client", async () => {
    const { received } = vendor();
    reportError("unhandled error", new Error("nobody hears this"), { status: 500 });
    expect(received).toEqual([]);
  });
});

/**
 * A caller writes `sentry-trace` and `baggage` at will, and Sentry's default follows them.
 * The API must decide itself, or any client could spend the span quota.
 */
describe("the error tracker's tracing", () => {
  const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
  const forged = {
    sentryTrace: `${TRACE_ID}-00f067aa0ba902b7-1`,
    baggage:
      "sentry-trace_id=4bf92f3577b34da6a3ce929d0e0e4736,sentry-sample_rand=0.0000001,sentry-sample_rate=1",
  };

  const tracedUnder = (tracesSampleRate: number) => {
    const client = trackerClient({ ...settings("http://127.0.0.1:9"), tracesSampleRate });
    return withScope((scope) => {
      scope.setClient(client);
      return continueTrace(forged, () =>
        startSpan({ name: "GET /api/v1/me" }, (span) => ({
          sampled: span.spanContext().traceFlags === 1,
          traceId: span.spanContext().traceId,
        })),
      );
    });
  };

  it("follows no caller's decision to trace, and keeps its trace id", () => {
    expect(tracedUnder(0.000_000_01)).toEqual({ sampled: false, traceId: TRACE_ID });
  });

  it("traces at its own rate", () => {
    expect(tracedUnder(1).sampled).toBe(true);
  });
});

describe("the tracker's trace headers", () => {
  const started = (keep: boolean) => () =>
    `
    import { init } from "@sentry/bun";
    import { trackerOptions } from "./src/integrations/sentry";
    const options = trackerOptions({ dsn: "http://k@127.0.0.1:9/1", environment: "test", sampleRate: 1 });
    ${keep ? "" : "delete options.tracePropagationTargets;"}
    init(options);`;

  it("reach no host: every one the API calls is a vendor's", async () => {
    expect(await traceHeadersReach(`${import.meta.dir}/../../..`, started(true))).toEqual({
      api: false,
      foreign: false,
    });
    // The SDK's default, which the options replace, sends them everywhere.
    expect((await traceHeadersReach(`${import.meta.dir}/../../..`, started(false))).foreign).toBe(
      true,
    );
  }, 30_000);
});
