import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { expect, test } from "./fixtures";
import { paths } from "./helpers";

// The build's DSN names a stand-in only this spec listens on. Other specs'
// pages report there too, so it reads only the envelopes it marked.
const DSN = process.env.E2E_SENTRY_DSN ?? "";

interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

const received: Received[] = [];
// One listener at a time on the stand-in's port (`playwright.config.ts`).
test.describe.configure({ mode: "serial" });
let standIn: Server;

test.beforeAll(async () => {
  if (!DSN) throw new Error("E2E_SENTRY_DSN is not set: run the suite through scripts/test-e2e.ts");
  standIn = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({
        path: request.url ?? "",
        headers: request.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      response.writeHead(200, {
        "content-type": "application/json",
        "x-sentry-rate-limits": "60:error:key",
        "set-cookie": "vendor=1",
      });
      response.end('{"id":"0"}');
    });
  });
  const port = Number(new URL(DSN).port);
  await new Promise<void>((resolve, reject) => {
    standIn.once("error", (error: NodeJS.ErrnoException) =>
      reject(
        error.code === "EADDRINUSE"
          ? new Error(
              `Port ${port}, where the build's DSN names the stand-in of Sentry (SUITE_BUILD_ENV, scripts/test-e2e.ts), is taken: stop what listens there, or another run of this spec.`,
            )
          : error,
      ),
    );
    standIn.listen(port, "127.0.0.1", resolve);
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => standIn?.close(resolve));
});

test("a signed-in page's error report reaches the tracker through our relay, without its cookie", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.en.dashboard);
  const cookies = (await page.context().cookies()).map((cookie) => cookie.value);
  expect(cookies.length).toBeGreaterThan(0);

  const marker = crypto.randomUUID();
  const envelope = [
    JSON.stringify({ event_id: marker.replaceAll("-", ""), dsn: DSN }),
    JSON.stringify({ type: "event" }),
    JSON.stringify({ message: `probe ${marker}` }),
  ].join("\n");
  // Posted as the SDK posts: same origin, cookies sent.
  const answer = await page.evaluate(async (body) => {
    const response = await fetch("/api/faults", {
      method: "POST",
      body,
      headers: { "content-type": "text/plain;charset=UTF-8" },
      credentials: "same-origin",
    });
    return {
      status: response.status,
      rateLimits: response.headers.get("x-sentry-rate-limits"),
      csp: response.headers.get("content-security-policy"),
      setCookie: response.headers.get("set-cookie"),
    };
  }, envelope);

  // No CSP means the relay answered, not the proxy. It relays the back-off
  // header but not the cookie.
  expect(answer).toEqual({ status: 200, rateLimits: "60:error:key", csp: null, setCookie: null });
  const ours = received.filter((sent) => sent.body.includes(marker));
  expect(ours).toHaveLength(1);
  const [sent] = ours;
  expect(sent?.path).toBe(`/api/${new URL(DSN).pathname.slice(1)}/envelope/`);
  expect(sent?.headers.cookie).toBeUndefined();
  expect(sent?.headers.authorization).toBeUndefined();
  expect(sent?.headers["content-type"]).toBe("text/plain;charset=UTF-8");
  for (const value of cookies) expect(JSON.stringify(sent)).not.toContain(value);
  expect(sent?.body).toBe(envelope);
});

test("an error the page does not catch reaches the tracker through the SDK's own tunnel, without its cookie", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.en.dashboard);
  const cookies = (await page.context().cookies()).map((cookie) => cookie.value);
  const marker = `uncaught ${crypto.randomUUID()}`;
  await page.evaluate((message) => {
    queueMicrotask(() => {
      throw new Error(message);
    });
  }, marker);

  await expect.poll(() => received.filter((sent) => sent.body.includes(marker)).length).toBe(1);
  const [sent] = received.filter((entry) => entry.body.includes(marker));
  expect(sent?.path).toBe(`/api/${new URL(DSN).pathname.slice(1)}/envelope/`);
  expect(sent?.headers.cookie).toBeUndefined();
  for (const value of cookies) expect(JSON.stringify(sent)).not.toContain(value);
});
