import { randomUUID } from "node:crypto";
import { testClientAddress } from "@app/tooling/accounts";
import type { ApiRoute } from "@app/types";
import {
  type APIRequestContext,
  type BrowserContext,
  type BrowserContextOptions,
  test as base,
  expect,
  type Frame,
  type Page,
  type Request,
} from "@playwright/test";
import { BoardCanvas } from "./board-canvas";
import { closeDb, deleteAccounts, deleteOrganizations, promoteToPlatformAdmin } from "./db";
import { awaitHydrationOnLoad, TEST_OTP, t, trackCspViolations } from "./helpers";

/**
 * Each test gets its own client address, accounts and clean-up. Import `test`
 * and `expect` from here, never from `@playwright/test`.
 *
 * - `clientIp` is sent as `x-forwarded-for`, so one test never spends
 *   another's per-IP rate limit.
 * - `signUp` goes through the API, far faster than the screens. A test of the
 *   sign-in screens uses them and hands the address to `trackAccount`.
 * - Every page fails the test on a CSP violation, and its `goto()` and
 *   `reload()` return once React hydrated.
 */

export interface Account {
  email: string;
  name: string;
  userId: string;
  organization: { id: string; name: string } | null;
}

export interface AccountOptions {
  name?: string;
  /**
   * The name of the account's own organization, which its onboarding makes. Defaults to the
   * person's; `null` names it after the person and answers none, for a test about another's.
   */
  organization?: string | null;
  admin?: boolean;
}

interface Fixtures {
  clientIp: string;
  /** A value unique to this test and this run, for addresses and names. */
  unique: (label: string) => string;
  /**
   * Deletes a screen-made account after the test. Pass its organization too:
   * once the test removes or replaces the owner, it is no longer found through them.
   */
  trackAccount: (email: string, organizationId?: string) => void;
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  signUp: (options?: AccountOptions, target?: BrowserContext) => Promise<Account>;
  /** A signed-in account on `page`, with an organization of its own. */
  account: Account;
  /** The board open on `page`. */
  canvas: BoardCanvas;
}

interface WorkerFixtures {
  database: undefined;
}

// Better Auth refuses a cookie-bearing POST without an `Origin`.
async function post(request: APIRequestContext, origin: string, path: string, data: unknown) {
  const response = await request.post(path, { data, headers: { origin } });
  expect(response.status(), `${path}: ${await response.text()}`).toBe(200);
  return response.json();
}

/** Open for the page's whole life, so a settled context does not wait for it. */
const REALTIME_STREAM = ("POST /api/v1/realtime" satisfies ApiRoute).slice("POST ".length);
/** A board's room, open as long as the board is (`POST /api/v1/boards/{id}/live`). */
const BOARD_ROOM = /^\/api\/v1\/boards\/[^/]+\/live$/;
// A link's prefetch starts within a frame or two of the link showing, so a lull this long ends the burst.
const QUIET_MS = 250;
// A request open longer is the test's own fault: the close goes ahead and fails the test naming it.
const SETTLE_CAP_MS = 5_000;

/** Closes the context once settled, resolving to the requests still open at the cap: none, settled. */
export type SettledClose = () => Promise<string[]>;

/**
 * Closing a context aborts its requests in the browser only: the web server goes on rendering
 * them, and a render reading rows the purge is deleting answers a refusal it logs as an error.
 * So a context closes once nothing but the realtime stream and a board's room have been in flight for `QUIET_MS`.
 * A link shown by the test's last step, a detail page's "edit" for one, sends a prefetch
 * that renders the whole page on the server.
 *
 * A new document, a `reload()` or a `goto()`, cancels the requests its predecessor left open,
 * and Playwright then reports neither their end nor their failure: one whose answer had started
 * stays open in its eyes for ever. So a frame committing a new document settles them, as the
 * failure of a request the browser cut off does. A same-document move, Next's client navigation,
 * keeps its requests: only a frame whose navigation request was answered commits a new document.
 *
 * The lull is a timer each change restarts, not a poll: settling is that silence.
 */
export function closesSettled(context: BrowserContext, capMs = SETTLE_CAP_MS): SettledClose {
  const open = new Set<Request>();
  let changed = () => {};
  const settle = (request: Request) => {
    if (open.delete(request)) changed();
  };
  context.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === REALTIME_STREAM || BOARD_ROOM.test(path)) return;
    open.add(request);
    changed();
  });
  context.on("requestfinished", settle);
  context.on("requestfailed", settle);

  const committing = new Set<Frame>();
  context.on("response", (response) => {
    const request = response.request();
    const redirect = response.status() >= 300 && response.status() < 400;
    const frame = request.isNavigationRequest() && !redirect ? frameOf(request) : null;
    if (frame) committing.add(frame);
  });
  const watch = (page: Page) =>
    page.on("framenavigated", (frame) => {
      if (!committing.delete(frame)) return;
      for (const request of open) {
        if (!request.isNavigationRequest() && frameOf(request) === frame) settle(request);
      }
    });
  context.pages().forEach(watch);
  context.on("page", watch);

  return async () => {
    const stillOpen = await new Promise<string[]>((resolve) => {
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const done = () => {
        clearTimeout(quiet);
        clearTimeout(cap);
        changed = () => {};
        resolve([...open].map((request) => `${request.method()} ${request.url()}`));
      };
      const cap = setTimeout(done, capMs);
      changed = () => {
        clearTimeout(quiet);
        if (open.size === 0) quiet = setTimeout(done, QUIET_MS);
      };
      changed();
    });
    await context.close();
    return stillOpen;
  };
}

const OPEN_AT_CLOSE = "requests still open when the context closed (closesSettled())";

/** A service worker's request has no frame, nor has the first of a tab a link opened. */
function frameOf(request: Request): Frame | null {
  try {
    return request.frame();
  } catch {
    return null;
  }
}

/**
 * The Firefox that plays the journeys has no graphics card, unlike Chrome, which draws in software:
 * the board says so until the sentence is closed, over the controls a journey presses.
 */
const closesNoGpu = (page: Page) =>
  page.addLocatorHandler(
    page.locator("[data-slot=toast]", { hasText: t("fr", "boards.board.noGpu.title") }),
    (said) => said.getByRole("button", { name: t("fr", "common.ui.dismiss") }).click(),
  );

export const test = base.extend<Fixtures, WorkerFixtures>({
  database: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this pattern.
    async ({}, use) => {
      await use(undefined);
      await closeDb();
    },
    { scope: "worker", auto: true },
  ],

  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this pattern.
  clientIp: async ({}, use) => {
    await use(testClientAddress(randomUUID()));
  },

  extraHTTPHeaders: async ({ clientIp }, use) => {
    await use({ "x-forwarded-for": clientIp });
  },

  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this pattern.
  unique: async ({}, use) => {
    const id = randomUUID().slice(0, 8);
    await use((label) => `${label}-${id}`);
  },

  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this pattern.
  trackAccount: async ({}, use) => {
    const emails: string[] = [];
    const organizations: string[] = [];
    await use((email, organizationId) => {
      emails.push(email);
      if (organizationId) organizations.push(organizationId);
    });
    await deleteOrganizations(organizations);
    await deleteAccounts(emails);
  },

  // Depends on `trackAccount` so it tears down first. A page still open during
  // the purge, or a render the server still runs for it, gets 401, 403, 404 or
  // 409 against rows being deleted (`closesSettled()`).
  context: async ({ context, browserName, trackAccount: _purgedAfterClose }, use) => {
    // Its clipboard is opened by `playwright.config.ts`, and it knows no such permission.
    if (browserName === "firefox") context.grantPermissions = async () => {};
    context.on("page", awaitHydrationOnLoad);
    const close = closesSettled(context);
    await use(context);
    expect(await close(), OPEN_AT_CLOSE).toEqual([]);
  },

  page: async ({ page, browserName }, use, testInfo) => {
    const violations = trackCspViolations(page);
    const said: string[] = [];
    page.on("pageerror", (error) => said.push(error.stack ?? error.message));
    page.on("console", (message) => {
      if (message.type() === "error") said.push(message.text());
    });
    if (browserName === "firefox") await closesNoGpu(page);
    await use(page);
    // A page that fell to its error screen says nothing of why: its browser does, beside the failure.
    if (testInfo.status !== testInfo.expectedStatus && said.length > 0)
      console.log(`The browser said, in ${testInfo.title}:\n${said.join("\n")}`);
    expect(violations, "Content Security Policy violations").toEqual([]);
  },

  // Depends on `trackAccount`, as `context` does, to close before the purge.
  newContext: async (
    { browser, clientIp, baseURL, storageState, trackAccount: _purgedAfterClose },
    use,
  ) => {
    const closers: SettledClose[] = [];
    const violations: string[][] = [];
    await use(async (options = {}) => {
      const context = await browser.newContext({
        baseURL,
        // The refused consent of `playwright.config.ts`, unless `options` overrides it.
        storageState,
        ...options,
        extraHTTPHeaders: { "x-forwarded-for": clientIp, ...options.extraHTTPHeaders },
      });
      context.on("page", (page) => {
        awaitHydrationOnLoad(page);
        violations.push(trackCspViolations(page));
      });
      closers.push(closesSettled(context));
      return context;
    });
    const stillOpen = await Promise.all(closers.map((close) => close()));
    expect(stillOpen.flat(), OPEN_AT_CLOSE).toEqual([]);
    expect(violations.flat(), "Content Security Policy violations").toEqual([]);
  },

  signUp: async ({ context, unique, trackAccount, baseURL }, use) => {
    const origin = new URL(baseURL ?? "http://localhost:3100").origin;
    let count = 0;

    await use(async (options = {}, target = context) => {
      const name = options.name ?? "Test Person";
      const n = count++;
      const email = `${unique("e2e")}-${n}@example.com`;
      trackAccount(email);

      await post(target.request, origin, "/api/auth/email-otp/send-verification-otp", {
        email,
        type: "sign-in",
      });
      await post(target.request, origin, "/api/auth/sign-in/email-otp", {
        email,
        otp: TEST_OTP,
        name,
      });

      // The onboarding, as a person finishes it: a person holds no organization until they make one
      // (decision 0027), so each account makes its own, named as the test asks or after the person.
      const organizationName = options.organization === undefined ? name : options.organization;
      const onboarded = await target.request.post("/api/v1/onboarding", {
        data: { name, organizationName: organizationName ?? `Organisation de ${name}` },
        headers: { origin },
      });
      expect(onboarded.status(), await onboarded.text()).toBe(200);
      const landing: { id: string } = (await onboarded.json()).data;
      const me = await target.request.get("/api/v1/me");
      expect(me.status()).toBe(200);
      const userId: string = (await me.json()).data.id;
      trackAccount(email, landing.id);
      const organization: Account["organization"] =
        organizationName === null ? null : { id: landing.id, name: organizationName };
      if (options.admin) await promoteToPlatformAdmin(userId);
      return { email, name, userId, organization };
    });
  },

  account: async ({ signUp }, use) => {
    await use(await signUp());
  },

  canvas: async ({ page }, use) => {
    await use(new BoardCanvas(page));
  },
});

export { expect };
