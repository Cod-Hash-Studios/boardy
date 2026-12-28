import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCALES, type Locale } from "@app/types";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, request, test } from "@playwright/test";
import { isDomain, messageFile } from "../src/i18n/domains";
import { localizedPath } from "../src/i18n/paths";
import type { AppPathname } from "../src/i18n/routing";
import { PHONE } from "./viewports";

// Selectors read from the message files: rewording a label breaks no test,
// and a missing key throws.

const messages: Record<string, Record<string, unknown>> = {};

export function t(locale: Locale, path: string, values: Record<string, string> = {}): string {
  const [domain, ...keys] = path.split(".");
  const cacheKey = `${locale}/${domain}`;
  if (!messages[cacheKey]) {
    if (!domain || !isDomain(domain)) throw new Error(`Missing message ${locale}:${path}`);
    const file = join(import.meta.dirname, "..", "..", "..", messageFile(domain, locale));
    messages[cacheKey] = JSON.parse(readFileSync(file, "utf8"));
  }
  let node: unknown = messages[cacheKey];
  for (const key of keys) node = (node as Record<string, unknown>)?.[key];
  if (typeof node !== "string") throw new Error(`Missing message ${locale}:${path}`);
  // A name laid as it is: a plural is not read here.
  return Object.entries(values).reduce(
    (said, [key, value]) => said.replace(`{${key}}`, value),
    node,
  );
}

export const TEST_OTP = process.env.AUTH_TEST_OTP || "123456";

/** The `NEXT_PUBLIC_APP_URL` the build inlined, which canonical and sitemap URLs name. */
export const APP_URL = process.env.E2E_APP_URL ?? "";

const PAGES = {
  login: "/login",
  devLogin: "/dev-login",
  dashboard: "/dashboard",
  onboarding: "/onboarding",
  start: "/start",
  // The addresses the settings had before, kept by redirects.
  account: "/account",
  organization: "/organization",
  settings: "/settings",
  profile: "/settings/profile",
  preferences: "/settings/preferences",
  notificationSettings: "/settings/notifications",
  organizationSettings: "/settings/organization",
  members: "/settings/members",
  activity: "/settings/activity",
  notifications: "/notifications",
  admin: "/admin/users",
  adminStats: "/admin/stats",
  home: "/",
} as const satisfies Record<string, AppPathname>;

/**
 * Only the template's own routes. A module's route lives in its spec, so
 * deleting a module never edits this helper.
 */
export const paths = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    Object.fromEntries(
      Object.entries(PAGES).map(([page, pathname]) => [page, localizedPath(locale, pathname)]),
    ),
  ]),
) as Record<Locale, Record<keyof typeof PAGES, string>>;

/** STA-01, STA-04: what a new person wants to make, sent from the one field; the start opens. */
export async function beginStart(page: Page, words: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${paths.en.onboarding}$`));
  await page.getByRole("textbox", { name: t("en", "start.arrival.title") }).fill(words);
  await page.getByRole("button", { name: t("en", "start.arrival.send") }).click();
  await expect(page).toHaveURL(new RegExp(`${paths.en.start}$`));
}

/** A new person in a hurry: the start begun, then left for good (STA-16), and the home opened. */
export async function finishOnboarding(page: Page): Promise<void> {
  await beginStart(page, "A page for a wooden armchair");
  await page.getByRole("button", { name: t("en", "start.references.skip"), exact: true }).click();
  await expect(
    page.getByRole("button", { name: t("en", "start.back"), exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: t("en", "start.skip"), exact: true }).click();
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]{36}/);
  await page.goto(paths.en.dashboard);
}

/** Assumes the page is already on the login page. */
export async function reachCodeStep(page: Page, locale: Locale, email: string): Promise<Locator> {
  await page.getByLabel(t(locale, "auth.emailLabel")).fill(email);
  await page.getByRole("button", { name: t(locale, "auth.sendCode") }).click();
  const codeInput = page.getByLabel(t(locale, "auth.codeLabel"));
  await expect(codeInput).toBeVisible();
  return codeInput;
}

/**
 * Assumes the page is already on the login page. A full code submits itself,
 * so nothing is pressed: a press would land on a pending or gone button.
 */
export async function signInWithOtp(page: Page, locale: Locale, email: string): Promise<void> {
  const codeInput = await reachCodeStep(page, locale, email);
  await codeInput.fill(TEST_OTP);
  await expect(page).not.toHaveURL(new RegExp(`${paths[locale].login}(\\?|$)`));
}

/**
 * A click before hydration (`HydrationMark`) is lost. A document the app did
 * not render, such as JSON or an image, has no `lang` and is not waited for.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            !document.documentElement.lang || document.documentElement.dataset.hydrated === "true",
        ),
      {
        message: `React never hydrated ${page.url()}: does every layout rendering <html> mount HydrationMark?`,
        timeout: 15_000,
      },
    )
    .toBe(true);
}

/** Navigations return once hydrated, except a load with `waitUntil: "commit"`. */
export function awaitHydrationOnLoad(page: Page): void {
  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  const goBack = page.goBack.bind(page);
  const goForward = page.goForward.bind(page);
  const hydrated = async <T>(response: T, waitUntil?: string): Promise<T> => {
    if (waitUntil !== "commit") await waitForHydration(page);
    return response;
  };
  page.goto = async (url, options) => hydrated(await goto(url, options), options?.waitUntil);
  page.reload = async (options) => hydrated(await reload(options), options?.waitUntil);
  page.goBack = async (options) => hydrated(await goBack(options), options?.waitUntil);
  page.goForward = async (options) => hydrated(await goForward(options), options?.waitUntil);
}

export function trackCspViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  return violations;
}

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// Adds an experimental axe rule for a criterion of that level:
// `label-content-name-mismatch` is SC 2.5.3, which voice control relies on.
const AXE_OPTIONS = {
  runOnly: { type: "tag" as const, values: WCAG_TAGS },
  rules: { "label-content-name-mismatch": { enabled: true } },
};

const AUDIT_ATTEMPTS = 5;

/**
 * Audits the page as it stands with axe and fails on any violation, naming
 * each rule and the elements it flagged. It decides what can be decided
 * mechanically — names, labels, contrast, ARIA, landmarks — not whether the
 * page is usable; that is still a person's review.
 *
 * A fading element is measured with its current opacity, so an audit counts
 * only if the page holds still through all of it. Before each audit, the
 * check waits until the page has held still for two frames in a row: no
 * finite animation or transition runs (an infinite one, a skeleton's pulse,
 * never ends and is left running, and one the scroll drives stands still
 * with the page), and no toast still carries `data-starting-style`
 * — a toast is inserted transparent, and its fade-in starts only once
 * Base UI takes that attribute off. The wait cannot see what has
 * not arrived yet, such as a toast a mutation shows a moment after the page
 * shows its result, so the audit also records each finite transition or
 * animation that starts while it runs. If one did, the audit measured a page
 * in motion: its result is thrown away and the page audited again once it
 * settles. A real violation fails every attempt.
 *
 * `exclude` is for markup the page frames but does not write, such as a
 * sandboxed email preview.
 */
export async function expectAccessible(
  page: Page,
  { exclude = [] }: { exclude?: readonly string[] } = {},
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await page.waitForFunction(holdsStillThenRecordMotion);
    const builder = new AxeBuilder({ page }).options(AXE_OPTIONS);
    for (const selector of exclude) builder.exclude(selector);
    const { violations } = await builder.analyze();
    const moved = await page.evaluate(
      () => (window as { __auditMotion?: string[] }).__auditMotion ?? [],
    );
    if (moved.length > 0 && attempt < AUDIT_ATTEMPTS) continue;
    expect(moved, "the page never held still through an audit").toEqual([]);
    const report = violations.flatMap((violation) =>
      violation.nodes.map(
        (node) =>
          `${violation.id} (${violation.impact}) on ${page.url()}: ${node.html.slice(0, 160)} — ${node.failureSummary ?? ""}`,
      ),
    );
    expect(report).toEqual([]);
    return;
  }
}

/**
 * Polled once per frame. It must stay synchronous: `waitForFunction` takes a
 * Promise as truthy and would stop at once. True after two still frames, and
 * from then it records every finite motion into `window.__auditMotion`.
 * Infinite animations, like a skeleton's pulse, are ignored. A Sonner toast
 * starts its fade only once it has `data-mounted="true"`.
 */
function holdsStillThenRecordMotion(): boolean {
  const page = window as {
    __auditStillFrames?: number;
    __auditMotion?: string[];
    __auditMotionStop?: () => void;
  };
  // A toast entering carries `data-starting-style` until its first frame.
  const toastsMounted = [...document.querySelectorAll("[data-slot=toast]")].every(
    (toast) => !toast.hasAttribute("data-starting-style"),
  );
  // An animation the page's scroll drives (`scroll-shadow`) is no motion in
  // time: it stands still while nothing scrolls, so it is left out as an
  // infinite one is.
  const finite = (animation: Animation | undefined) =>
    animation?.timeline === document.timeline &&
    animation?.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY;
  const still =
    toastsMounted &&
    document
      .getAnimations()
      .every((animation) => animation.playState !== "running" || !finite(animation));
  page.__auditStillFrames = still ? (page.__auditStillFrames ?? 0) + 1 : 0;
  if (page.__auditStillFrames < 2) return false;
  page.__auditStillFrames = 0;

  page.__auditMotionStop?.();
  const moved: string[] = [];
  page.__auditMotion = moved;
  const targetLabel = (target: EventTarget | null) =>
    target instanceof Element ? target.outerHTML.slice(0, 120) : String(target);
  const onTransition = (event: TransitionEvent) =>
    moved.push(`transition of ${event.propertyName} on ${targetLabel(event.target)}`);
  const onAnimation = (event: AnimationEvent) => {
    const started =
      event.target instanceof Element
        ? event.target
            .getAnimations()
            .find((animation) => (animation as CSSAnimation).animationName === event.animationName)
        : undefined;
    if (started && !finite(started)) return;
    moved.push(`animation ${event.animationName} on ${targetLabel(event.target)}`);
  };
  document.addEventListener("transitionrun", onTransition, true);
  document.addEventListener("animationstart", onAnimation, true);
  page.__auditMotionStop = () => {
    document.removeEventListener("transitionrun", onTransition, true);
    document.removeEventListener("animationstart", onAnimation, true);
  };
  return true;
}

export async function applyTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.evaluate((value) => localStorage.setItem("theme", value), theme);
  await page.reload();
  if (theme === "dark") await expect(page.locator("html")).toHaveClass(/dark/);
  else await expect(page.locator("html")).not.toHaveClass(/dark/);
}

/**
 * Audits in light then dark, then checks the phone width once. Each theme
 * reloads the page, so `reach` must reopen a dialog, menu or refused form.
 */
export async function expectScreenInBothThemes(
  page: Page,
  {
    reach = async () => {},
    exclude = [],
  }: { reach?: () => Promise<void>; exclude?: readonly string[] } = {},
): Promise<void> {
  test.info().setTimeout(test.info().timeout * 2);
  for (const theme of ["light", "dark"] as const) {
    await applyTheme(page, theme);
    await reach();
    await expectAccessible(page, { exclude });
  }
  await expectFitsPhone(page);
}

/**
 * Fails when the page is wider than `PHONE`. It reads three things:
 *
 * - the document's scroll width;
 * - each visible element past the right edge, since a `position: fixed` box
 *   widens no document yet the screen cuts it;
 * - `overflow-x` on `html` and `body`, where `hidden` or `clip` would mask the other two.
 *
 * A table scrolling in its own container passes, and so does a decoration, said to no one, that the
 * box it is in cuts at its edge.
 */
export async function expectFitsPhone(page: Page): Promise<void> {
  await page.setViewportSize(PHONE);
  const problems = await page.evaluate(overflowsOfTheScreen, NAMED_AT_MOST);
  expect(problems, `${page.url()} is wider than the phone`).toEqual([]);
}

const NAMED_AT_MOST = 5;

// Waits two frames so a `matchMedia` component has rendered at the new width.
async function overflowsOfTheScreen(atMost: number): Promise<string[]> {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const width = window.innerWidth;
  const root = document.documentElement;
  const problems: string[] = [];
  // An open dialog, sheet or menu locks the page's scroll, Base UI setting
  // `overflow: hidden` in the `style` of `<html>` or `<body>`, whichever
  // scrolls the page, while its modal popup is open: a lock, not a mask,
  // which the document's scroll width and the elements' edges still read
  // through. A hidden with no modal popup open is a mask.
  const modal = document.querySelector(
    "[role=dialog], [role=alertdialog], [role=menu], [role=listbox]",
  );
  const locked = (element: HTMLElement) => modal !== null && element.style.overflowX === "hidden";
  for (const element of [root, document.body]) {
    const overflow = getComputedStyle(element).overflowX;
    if (overflow === "clip" || (overflow === "hidden" && !locked(element)))
      problems.push(`<${element.localName}> hides its overflow (${overflow})`);
  }
  if (root.scrollWidth > width)
    problems.push(`the document is ${root.scrollWidth}px wide, the screen ${width}px`);

  // An element in a box that scrolls horizontally is that box's to show; a decoration, its to cut.
  // A fixed element escapes every ancestor's overflow.
  const contained = (element: Element) => {
    if (getComputedStyle(element).position === "fixed") return false;
    for (let box = element.parentElement; box && box !== document.body; box = box.parentElement) {
      const { overflowX } = getComputedStyle(box);
      if (["auto", "scroll"].includes(overflowX)) return true;
      if (box.ariaHidden === "true" && ["clip", "hidden"].includes(overflowX)) return true;
    }
    return false;
  };
  const named: { element: Element; right: number }[] = [];
  for (const element of document.body.querySelectorAll("*")) {
    const box = element.getBoundingClientRect();
    if (box.right <= width + 1 || box.width === 0 || box.height === 0) continue;
    if (!element.checkVisibility({ visibilityProperty: true })) continue;
    if (contained(element)) continue;
    // Only the outermost: its descendants pass the edge with it.
    if (named.some(({ element: outer }) => outer.contains(element))) continue;
    named.push({ element, right: box.right });
  }
  const text = (element: Element) =>
    (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  for (const { element, right } of named.sort((a, b) => b.right - a.right).slice(0, atMost))
    problems.push(`<${element.localName}> “${text(element)}” ends at ${Math.round(right)}px`);
  return problems;
}

/**
 * ⌘Z or Ctrl+Z as the page reads the platform: the browser's emulated device, whose user agent may
 * name another system than the machine's (`ControlOrMeta` follows the machine). The bar's button
 * says which in `aria-keyshortcuts`.
 */
export async function pressHistory(page: Page, chord: "undo" | "redo"): Promise<void> {
  const shortcut = await page
    .getByRole("button", { name: t("en", "boards.board.undo"), exact: true })
    .getAttribute("aria-keyshortcuts");
  const key = shortcut?.startsWith("Meta") ? "Meta" : "Control";
  await page.keyboard.press(chord === "undo" ? `${key}+z` : `${key}+Shift+z`);
}

/** A write of the API as the signed-in person, in an organization; refused, it fails the test. */
export async function apiWrite(
  page: Page,
  organizationId: string,
  path: string,
  data: unknown,
  method: "POST" | "PUT" = "POST",
) {
  const answer = await page.request.fetch(path, {
    method,
    data,
    headers: {
      origin: new URL(page.url()).origin,
      "x-organization-id": organizationId,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect(answer.ok(), `${path}: ${answer.status()} ${await answer.text()}`).toBe(true);
  return (await answer.json()).data;
}

/** A new project's board, for a journey that starts on one. */
export async function newBoard(page: Page, organizationId: string, name = "Maquettes app") {
  await page.goto("/dashboard");
  const project = await apiWrite(page, organizationId, "/api/v1/projects", {
    name: "Pomelo",
    logo: { color: "#ff7a45" },
  });
  const boards = `/api/v1/projects/${project.id}/boards`;
  return { project, board: await apiWrite(page, organizationId, boards, { name }) };
}

/** The screen « Accueil », written through the person's synced folder: a screen is an agent's alone. */
export async function writeScreen(
  page: Page,
  organizationId: string,
  ids: { projectId: string; boardId: string; pageId: string },
  place: { x: number; y: number; w: number; h: number },
): Promise<string> {
  const origin = new URL(page.url()).origin;
  const link = await apiWrite(page, organizationId, "/api/v1/agent-links", {
    kind: "folder",
    name: "Claude Code · e2e",
    scope: [{ kind: "project", id: ids.projectId }],
  });
  const agent = await request.newContext({
    baseURL: origin,
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { authorization: `Bearer ${link.secret}`, origin },
  });
  const answer = await agent.fetch(`/api/v1/boards/${ids.boardId}/screens/accueil.html`, {
    method: "PUT",
    data: {
      html: "<!doctype html><html><body><h1>Accueil</h1></body></html>",
      title: "Accueil",
      pageId: ids.pageId,
      ...place,
    },
    headers: { "Idempotency-Key": crypto.randomUUID() },
  });
  expect(answer.ok(), `PUT accueil.html: ${answer.status()}`).toBe(true);
  const id = ((await answer.json()).data as { id: string }).id;
  await agent.dispose();
  return id;
}
