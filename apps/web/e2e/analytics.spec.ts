import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { CONSENT_COOKIE_IN_PRODUCTION as CONSENT_COOKIE } from "@app/types";
import { expect, test } from "./fixtures";
import { paths, t } from "./helpers";

// The relay sends to `E2E_POSTHOG_HOST`, where only this spec listens. It
// starts from no consent, unlike every other spec.
const HOST = process.env.E2E_POSTHOG_HOST ?? "";

interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

const received: Received[] = [];
// One listener at a time on the stand-in's port (`playwright.config.ts`).
test.describe.configure({ mode: "serial" });
test.use({ storageState: { cookies: [], origins: [] } });
let standIn: Server;

test.beforeAll(async () => {
  if (!HOST)
    throw new Error("E2E_POSTHOG_HOST is not set: run the suite through scripts/test-e2e.ts");
  standIn = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({
        path: request.url ?? "",
        headers: request.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      response.writeHead(200, { "content-type": "application/json", "set-cookie": "vendor=1" });
      response.end('{"status":1}');
    });
  });
  const port = Number(new URL(HOST).port);
  await new Promise<void>((resolve, reject) => {
    standIn.once("error", (error: NodeJS.ErrnoException) =>
      reject(
        error.code === "EADDRINUSE"
          ? new Error(
              `Port ${port}, where the web's relay sends to the stand-in of PostHog (E2E_POSTHOG_HOST, scripts/test-e2e.ts), is taken: stop what listens there, or another run of this spec.`,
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

async function vendorTraces(page: import("@playwright/test").Page): Promise<string[]> {
  const cookies = (await page.context().cookies())
    .map((cookie) => cookie.name)
    .filter((name) => name !== CONSENT_COOKIE);
  const stores = await page.evaluate(() => [
    ...Object.keys(window.localStorage),
    ...Object.keys(window.sessionStorage),
  ]);
  return [...cookies, ...stores].filter((name) => /ph_|posthog/i.test(name));
}

test("refusing leaves no cookie and no storage of PostHog's, and sends nothing", async ({
  page,
}) => {
  await page.goto(paths.en.login);
  const banner = page.getByRole("region", { name: t("en", "common.consent.title") });
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: t("en", "common.consent.refuse") }).click();
  await expect(banner).toBeHidden();

  const consent = (await page.context().cookies()).find((cookie) => cookie.name === CONSENT_COOKIE);
  expect(consent?.value).toMatch(/^denied\./);
  // `__Host-` in the production build.
  expect(consent?.secure).toBe(true);
  expect(consent?.domain).toBe(new URL(page.url()).hostname);
  await page.reload();
  await expect(page.getByText(t("en", "common.consent.title"))).toBeHidden();
  expect(await vendorTraces(page)).toEqual([]);
  expect(received).toEqual([]);
});

test("accepting sends the page's view through our relay, without the page's cookies", async ({
  page,
}) => {
  await page.goto(paths.fr.login);
  const banner = page.getByRole("region", { name: t("fr", "common.consent.title") });
  await banner.getByRole("button", { name: t("fr", "common.consent.accept") }).click();

  // Matched by event name: a Web Vital batch carries `$pageview_id` too.
  const isView = (body: string) =>
    (JSON.parse(body) as { batch?: { event?: string }[] }).batch?.some(
      ({ event }) => event === "$pageview",
    ) ?? false;
  await expect.poll(() => received.filter((sent) => isView(sent.body)).length).toBe(1);
  const sent = received.find((candidate) => isView(candidate.body));
  expect(sent?.path).toBe("/e/");
  expect(sent?.headers.cookie).toBeUndefined();
  expect(sent?.headers["content-type"]).toContain("application/json");
  const consent = (await page.context().cookies()).find((cookie) => cookie.name === CONSENT_COOKIE);
  expect(sent?.body).not.toContain(consent?.value ?? "no cookie");
  const view = (
    JSON.parse(sent?.body ?? "{}") as { batch: { properties: Record<string, unknown> }[] }
  ).batch[0];
  // The route's pattern, never the loaded address, which is the locale's own (`/fr/connexion`).
  expect(view?.properties.$pathname).toBe("/login");
});
