import { expect, test } from "./fixtures";

const TOKEN = process.env.E2E_MONITOR_TOKEN ?? "";
const STATS_KEY = process.env.E2E_MONITOR_STATS_KEY ?? "";

interface Answer {
  status(): number;
  headers(): Record<string, string>;
  text(): Promise<string>;
}

async function shown(answer: Answer, path: string) {
  // A page answered carries its request's nonce in its markup and in the router's payload.
  const nonce = /'nonce-([^']+)'/.exec(answer.headers()["content-security-policy"] ?? "")?.[1];
  const plain = (text: string) =>
    (nonce ? text.replaceAll(nonce, "nonce") : text)
      .replaceAll(path, "<path>")
      // The router's payload names the path segment by segment, so the
      // differing word is replaced too.
      .replaceAll("metricz", "metrics")
      .replaceAll("statz", "stats")
      .replace(/nonce="[^"]*"|nonce-[^';]+/g, "nonce")
      // The moment the page was rendered, which its messages' provider carries.
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, "<now>")
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>")
      // Trace and span ids differ per request, since the build carries a DSN.
      .replace(/[0-9a-f]{32}(?:-[0-9a-f]{16}(?:-[01])?)?/g, "<trace>")
      // So does the number each trace is sampled by.
      .replace(/sentry-sample_rand=[\d.e-]+/g, "sentry-sample_rand=<rand>");
  const { date: _date, ...headers } = answer.headers();
  return {
    status: answer.status(),
    headers: Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name, plain(value)]),
    ),
    body: plain(await answer.text()),
  };
}

test("answers /internal/metrics without the token as a path the web does not serve", async ({
  playwright,
}) => {
  // A fresh context per request: a locale cookie from the first answer would
  // change the second.
  const send = async (method: "get" | "post", path: string, headers: Record<string, string>) => {
    const context = await playwright.request.newContext({
      baseURL: test.info().project.use.baseURL,
    });
    try {
      return await shown(await context[method](path, { headers, maxRedirects: 0 }), path);
    } finally {
      await context.dispose();
    }
  };
  for (const [path, unknown] of [
    ["/internal/metrics", "/internal/metricz"],
    ["/internal/metrics/api", "/internal/metricz/api"],
    // The proxy's matcher skips a path with a dot.
    ["/internal/metrics/x.json", "/internal/metricz/x.json"],
  ] as const) {
    const refusals: Record<string, string>[] = [{}, { "x-monitor-token": `${TOKEN}x` }];
    for (const headers of refusals)
      expect(await send("get", path, headers)).toEqual(await send("get", unknown, headers));
    const token = { "x-monitor-token": TOKEN };
    expect(await send("post", path, token)).toEqual(await send("post", unknown, token));
  }
});

test("answers /internal/stats without the key as a path the web does not serve", async ({
  playwright,
}) => {
  const send = async (method: "get" | "post", path: string, headers: Record<string, string>) => {
    const context = await playwright.request.newContext({
      baseURL: test.info().project.use.baseURL,
    });
    try {
      return await shown(await context[method](path, { headers, maxRedirects: 0 }), path);
    } finally {
      await context.dispose();
    }
  };
  const [path, unknown] = ["/internal/stats", "/internal/statz"];
  for (const headers of [{}, { "x-monitor-key": `${STATS_KEY}x` }] as Record<string, string>[])
    expect(await send("get", path, headers)).toEqual(await send("get", unknown, headers));
  const key = { "x-monitor-key": STATS_KEY };
  expect(await send("post", path, key)).toEqual(await send("post", unknown, key));
});

test("answers the monitor' figures, relayed from the API, with the key", async ({ request }) => {
  const answer = await request.get("/internal/stats?window_hours=3", {
    headers: { "x-monitor-key": STATS_KEY },
  });
  expect(answer.status()).toBe(200);
  const body = (await answer.json()) as { window: { hours: number }; metrics: object };
  expect(body.window.hours).toBe(3);
  expect(Object.keys(body.metrics).sort()).toEqual(["activated", "active_users", "signups"]);
});
