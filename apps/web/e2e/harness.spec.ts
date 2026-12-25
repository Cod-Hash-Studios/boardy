import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { insertBroadcastRows } from "./db";
import { closesSettled, expect, test } from "./fixtures";
import { expectScreenInBothThemes, paths, t, waitForHydration } from "./helpers";

/**
 * Proves the harness on the inbox, a screen that survives removing the
 * example module. Its rows use the core `broadcast_sent` type.
 *
 * The error boundary is reached through "Show more": no template screen
 * fetches in the browser on its own, since each arrives prefetched.
 */

// Widens the gap a loaded machine opens between the server's HTML and React listening.
async function holdScripts(page: Page): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/_next\/static\/chunks\/.*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

test("the server's HTML carries no hydration mark, and a click acts once it is set", async ({
  page,
  account,
}) => {
  await insertBroadcastRows(account);
  const release = await holdScripts(page);
  try {
    await page.goto(paths.fr.notifications, { waitUntil: "commit" });
    const markAll = page.getByRole("button", { name: t("fr", "notifications.markAllRead") });
    await markAll.waitFor();
    expect(await page.locator("html").getAttribute("data-hydrated")).toBeNull();
    release();
    await waitForHydration(page);
    await markAll.click();
    await expect(page.getByText(t("fr", "notifications.markedRead"))).toBeVisible();
  } finally {
    release();
  }
});

test("page.goto() returns once React hydrated the page, not at the HTML", async ({
  page,
  account,
}) => {
  await insertBroadcastRows(account);
  const release = await holdScripts(page);
  try {
    // While scripts are held no page can hydrate, so "true" proves goto()
    // waited for the release below. No timing is guessed.
    const markWhenReturned = page
      .goto(paths.fr.notifications, { waitUntil: "domcontentloaded" })
      .then(() => page.locator("html").getAttribute("data-hydrated"));
    await page.getByRole("button", { name: t("fr", "notifications.markAllRead") }).waitFor();
    release();
    expect(await markWhenReturned).toBe("true");
  } finally {
    release();
  }
});

test("the app's error boundary passes an accessibility audit in both themes", async ({
  page,
  account,
}) => {
  await insertBroadcastRows(account, 21);
  await page.goto(paths.fr.notifications);
  await page.route(
    (url) => url.pathname === "/api/v1/notifications" && url.searchParams.has("cursor"),
    (route) => route.fulfill({ json: { data: [null], page: { nextCursor: null } } }),
  );
  await expectScreenInBothThemes(page, {
    reach: async () => {
      await page.getByRole("button", { name: t("fr", "common.ui.showMore") }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: t("fr", "common.error") }),
      ).toBeVisible();
    },
  });
});

// Past the lull a settled context waits for, so only a request still open holds the close to it.
const PLANT_CAP_MS = 1_000;

test("a context closes once its requests settled, and names the one still open at its cap", async ({
  browser,
  baseURL,
}) => {
  // The purge runs after the close: a render the server still runs then answers a refusal it logs.
  const context = await browser.newContext({ baseURL });
  const close = closesSettled(context, PLANT_CAP_MS);
  let answer!: () => void;
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await context.route("**/held", async (route) => {
    await held;
    // The context closed meanwhile: there is nothing left to answer.
    await route.fulfill({ contentType: "text/html", body: "<p>held</p>" }).catch(() => null);
  });
  const page = await context.newPage();
  const sent = page.waitForRequest("**/held");
  // Aborted once the context closes, which the close's answer then shows.
  const loaded = page.goto("/held", { waitUntil: "commit" }).catch(() => null);
  await sent;

  expect(await close()).toEqual([`GET ${new URL("/held", baseURL).href}`]);
  answer();
  await loaded;
});

/**
 * A page whose first load fetches `/stream`, answered with its headers and a body that
 * never ends, the way a streamed render leaves the browser mid-answer.
 */
async function streamingOrigin(): Promise<{ origin: string; stop: () => void }> {
  let loads = 0;
  const server = createServer((request, response) => {
    if (request.url === "/stream") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.write("started");
      return;
    }
    loads += 1;
    response.writeHead(200, { "content-type": "text/html" });
    response.end(loads === 1 ? `<script>fetch("/stream")</script>` : "<p>again</p>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

test("a request the next document cut off does not hold the close", async ({ browser }) => {
  // Playwright reports neither the end nor the failure of a request a reload cancels mid-answer.
  const served = await streamingOrigin();
  try {
    const context = await browser.newContext();
    const close = closesSettled(context);
    const page = await context.newPage();
    const answered = page.waitForResponse("**/stream");
    await page.goto(served.origin);
    await answered;
    await page.reload();

    expect(await close()).toEqual([]);
  } finally {
    served.stop();
  }
});

test("a request open across a same-document move still holds the close", async ({ browser }) => {
  // Next's client navigation moves the address in the same document: its requests stay alive.
  const served = await streamingOrigin();
  try {
    const context = await browser.newContext();
    const close = closesSettled(context, PLANT_CAP_MS);
    const page = await context.newPage();
    const answered = page.waitForResponse("**/stream");
    await page.goto(served.origin);
    await answered;
    await page.evaluate(() => history.pushState(null, "", "/moved"));
    await page.waitForURL("**/moved");

    expect(await close()).toEqual([`GET ${served.origin}/stream`]);
  } finally {
    served.stop();
  }
});
