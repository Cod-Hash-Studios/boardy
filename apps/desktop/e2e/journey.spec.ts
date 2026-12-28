import { desktopReturnAddress } from "@app/types/modules/auth/desktop";
import { desktopOpenAddress } from "@app/types/modules/auth/desktop-links";
import { type ElectronApplication, expect, type Page } from "@playwright/test";
import {
  askToSignIn,
  choose,
  comeBack,
  pageAt,
  shellOf,
  signIn,
  test,
  watchBrowser,
} from "./desktop";
import { SEEN } from "./site";

/** The question of each page with unsaved changes, answered in turn with nothing shown. */
const answerLeaving = (app: ElectronApplication, ...answers: ("go" | "stay")[]) =>
  app.evaluate(({ dialog }, given) => {
    dialog.showMessageBoxSync = () => (given.shift() === "stay" ? 1 : 0);
  }, answers);

/** A press first: Chromium asks nothing for a page nobody touched. */
async function leaveUnsaved(page: Page): Promise<void> {
  await page.locator("h1").click();
  await page.evaluate(() => {
    window.onbeforeunload = (event) => event.preventDefault();
  });
}

/** Nothing of the app is on the screen, in the Dock, nor in front. */
async function expectUnseen(app: ElectronApplication): Promise<void> {
  const seen = await app.evaluate(({ app: electron, BaseWindow }) => ({
    windows: BaseWindow.getAllWindows().filter((window) => window.isVisible()).length,
    focused: BaseWindow.getFocusedWindow() !== null,
    dock: electron.dock?.isVisible() ?? false,
  }));
  expect(seen).toEqual({ windows: 0, focused: false, dock: false });
}

test("a person signs in by their browser, opens documents, and finds them again", async ({
  desktop,
}) => {
  const { site } = desktop;
  let app = await desktop.start();
  await expectUnseen(app);
  const browser = await watchBrowser(app);
  const shell = await shellOf(app);

  // Signed out: the shell's own panel, never the site's sign-in page.
  const { codeChallenge, state } = await askToSignIn(shell, browser, site.origin);

  // Another program's link changes nothing; the browser's own signs in.
  const code = "c".repeat(43);
  site.agree(code, codeChallenge);
  await comeBack(app, desktopReturnAddress(code, "x".repeat(43)));
  expect(site.exchanges()).toBe(0);
  await comeBack(app, desktopReturnAddress(code, state));
  await expect(shell.locator("#panel")).toBeHidden();
  expect(site.exchanges()).toBe(1);

  // A document is a page of the web, and no more.
  const home = app.windows().find((page) => page.url().endsWith("/dashboard")) as Page;
  await expect(home.locator("h1")).toHaveText(/dashboard$/);
  expect(
    await home.evaluate(async () => ({
      reach: ["boardyDesktop", "boardy", "require", "process", "module"].filter(
        (name) => name in window,
      ),
      cookie: document.cookie,
      camera: (await navigator.permissions.query({ name: "camera" as PermissionName })).state,
      place: (await navigator.permissions.query({ name: "geolocation" })).state,
    })),
  ).toEqual({ reach: ["boardyDesktop"], cookie: "", camera: "denied", place: "denied" });
  // The site's policy, which refuses the page's inline script, holds.
  expect(await home.title()).toMatch(/dashboard · Boardy$/);

  // Everything outside the product opens in the browser, and the page stays.
  const stood = home.url();
  await home.evaluate(() => void window.open("https://window.example.test/"));
  await home.evaluate(() => void window.open("file:///etc/passwd"));
  await home.locator("#link").click({ noWaitAfter: true });
  await home.evaluate(() => {
    window.location.href = "/boards/away?away=1";
  });
  await expect
    .poll(async () => (await browser()).slice(1))
    .toEqual([
      "https://window.example.test/",
      "https://link.example.test/",
      "https://redirect.example.test/",
    ]);
  expect(home.url()).toBe(stood);

  // A window of ours is a tab.
  const tabs = shell.getByRole("tab");
  await home.evaluate(() => void window.open("/boards/1"));
  await expect(tabs).toHaveText([/dashboard$/, "/boards/1"]);
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");

  // The palette goes back to the first, by its name.
  await choose(app, "go-to");
  await shell.getByRole("combobox").fill("dash");
  await expect(shell.getByRole("option")).toHaveCount(1);
  await shell.getByRole("combobox").press("Enter");
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(shell.locator("#palette")).toBeHidden();

  // Closed, then opened again.
  await choose(app, "close-tab");
  await expect(tabs).toHaveText(["/boards/1"]);
  await choose(app, "reopen-tab");
  await expect(tabs).toHaveText(["/boards/1", /dashboard$/]);

  // One page kept at its question keeps the window, and the tab of a page let go after it.
  await leaveUnsaved(await pageAt(app, home.url()));
  await tabs.nth(0).click();
  await leaveUnsaved(await pageAt(app, `${site.origin}/boards/1`));
  await answerLeaving(app, "stay", "go");
  await choose(app, "close-window");
  await expect.poll(() => app.windows().length).toBe(2);
  await expect(tabs).toHaveText(["/boards/1", /dashboard$/]);
  await answerLeaving(app);
  await tabs.nth(0).click();
  await tabs.nth(1).click();
  await expect.poll(() => app.windows().length).toBe(3);

  // It looks for news without keeping the session alive.
  expect(site.refreshes.length).toBeGreaterThan(0);
  expect(new Set(site.refreshes)).toEqual(new Set(["off"]));
  await expectUnseen(app);

  app = await desktop.start();
  const again = await shellOf(app);
  await expect(again.getByRole("tab")).toHaveText(["/boards/1", /dashboard$/]);
  await expect(again.getByRole("tab").nth(1)).toHaveAttribute("aria-selected", "true");
  // Still signed in, and only the tab shown is loaded.
  await expect(again.locator("#panel")).toBeHidden();
  await expect.poll(() => app.windows().length).toBe(2);
  await expectUnseen(app);
});

test("a link opens its page in a tab, the one that shows it already if there is one", async ({
  desktop,
}) => {
  const app = await desktop.start();
  await signIn(app, desktop.site);
  const tabs = (await shellOf(app)).getByRole("tab");
  const follow = (path: string) => comeBack(app, desktopOpenAddress(path) ?? "");
  await follow("/boards/1");
  await expect(tabs).toHaveText([/dashboard$/, "/boards/1"]);
  const board = await pageAt(app, `${desktop.site.origin}/boards/1`);
  // The web app hands no page over from here (`apps/web/src/lib/desktop-hand-off.ts`).
  expect(await board.evaluate(() => navigator.userAgent)).toContain(" Electron/");
  await tabs.nth(0).click();
  await follow("/login");
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await follow("/boards/1");
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(tabs).toHaveCount(2);
  await expectUnseen(app);
});

test("a sign-in refused says so, and starts again", async ({ desktop }) => {
  const app = await desktop.start();
  const browser = await watchBrowser(app);
  const shell = await shellOf(app);
  const panel = shell.locator("#panel");
  const { state } = await askToSignIn(shell, browser, desktop.site.origin);
  await expect(panel).toContainText("Waiting for your browser");

  // The site knows no such code: it expired, or was spent.
  await comeBack(app, desktopReturnAddress("c".repeat(43), state));
  await expect(panel).toContainText("You are not signed in yet");
  await expect(panel.getByRole("button")).toHaveText("Start again");

  await signIn(app, desktop.site);
  expect(desktop.site.exchanges()).toBe(2);
});

test("a link that starts the app a second time signs in the first", async ({ desktop }) => {
  test.skip(process.platform === "darwin", "macOS hands the link to the app that runs");
  const { site } = desktop;
  const app = await desktop.start();
  const shell = await shellOf(app);
  const { codeChallenge, state } = await askToSignIn(shell, await watchBrowser(app), site.origin);
  site.agree("c".repeat(43), codeChallenge);
  desktop.startAgain(desktopReturnAddress("c".repeat(43), state));
  await expect(shell.locator("#panel")).toBeHidden();
  await pageAt(app, `${site.origin}/dashboard`);
});

test("a site that does not answer is said, and tried again", async ({ desktop }) => {
  const { site } = desktop;
  const app = await desktop.start();
  await signIn(app, site);
  const panel = (await shellOf(app)).locator("#panel");
  site.fall(true);
  await choose(app, "reload");
  await expect(panel).toContainText("Boardy is not answering");
  await panel.getByRole("button").click();
  await expect(panel).toBeVisible();
  site.fall(false);
  await panel.getByRole("button").click();
  await expect(panel).toBeHidden();
});

test("a quit closes every window, and the next start finds each with its tabs", async ({
  desktop,
}) => {
  let app = await desktop.start();
  await signIn(app, desktop.site);
  await choose(app, "new-window");
  await expect.poll(() => app.windows().length).toBe(4);
  await choose(app, "new-tab");
  await expect.poll(() => app.windows().length).toBe(5);
  const gone = app.waitForEvent("close");
  await app.evaluate(({ app: electron }) => electron.quit());
  await gone;

  app = await desktop.start();
  const windows = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length);
  await expect.poll(windows).toBe(2);
  // Two windows' shells, and the one tab each shows.
  await expect.poll(() => app.windows().length).toBe(4);
  const strips = app.windows().filter((page) => page.url().startsWith("boardy-shell:"));
  const tabs = await Promise.all(strips.map((strip) => strip.getByRole("tab").count()));
  expect(tabs.sort()).toEqual([1, 2]);
});

test("the keyboard goes back to the page once a tab is chosen", async ({ desktop }) => {
  test.skip(process.platform !== "linux", "only Linux shows a window that no screen draws");
  const { origin } = desktop.site;
  const app = await desktop.start({ shown: true });
  await signIn(app, desktop.site);
  const shell = await shellOf(app);
  // Asked of Electron: Playwright tells every page that it has the focus.
  const holder = expect.poll(() =>
    app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL()),
  );
  const [home, board] = [`${origin}/dashboard`, `${origin}/boards/1`];
  await holder.toBe(home);
  const page = await pageAt(app, home);
  await page.evaluate(() => void window.open("/boards/1"));
  await holder.toBe(board);

  const tabs = shell.getByRole("tab");
  await tabs.nth(0).click();
  await holder.toBe(home);
  // The tab already shown keeps nothing for itself either.
  await tabs.nth(0).click();
  await holder.toBe(home);

  await choose(app, "go-to");
  await holder.toBe(shell.url());
  await shell.getByRole("combobox").press("Escape");
  await holder.toBe(home);
  await choose(app, "close-tab");
  await holder.toBe(board);
});

/** Seen as the web app shows a screen: its picture read, its page and its files kept by the site. */
async function seeScreen(page: Page): Promise<void> {
  await page.evaluate(async (seen) => {
    const held = seen.repeat(1000);
    await (await fetch("/pictures/1")).arrayBuffer();
    const store = await new Promise<IDBDatabase>((done) => {
      const asked = indexedDB.open("boardy-screens", 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore("bytes");
      asked.onsuccess = () => done(asked.result);
    });
    const write = store.transaction("bytes", "readwrite");
    write.objectStore("bytes").put(new Blob([held]), "blob");
    write.objectStore("bytes").put(held, "row");
    await new Promise((done) => {
      write.oncomplete = done;
    });
    await (await caches.open("pages")).put("/screen", new Response(held));
    localStorage.setItem("board-preferences", "kept for the person's return");
  }, SEEN);
}

test("a sign-out leaves nothing of the screens seen on the disk", async ({ desktop }) => {
  const { site } = desktop;
  let app = await desktop.start();
  await signIn(app, site);
  const page = await pageAt(app, `${site.origin}/dashboard`);
  await seeScreen(page);
  await expect.poll(desktop.onDisk).toBeGreaterThan(2);

  // As the web app does: the session ended, then its open page.
  await page.evaluate(() => fetch("/api/auth/sign-out", { method: "POST" }));
  await page.goto(`${site.origin}/shared`);
  await expect.poll(desktop.onDisk).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem("board-preferences"))).not.toBeNull();

  // Ended from elsewhere while the app was closed, on a page that asks for no session.
  await choose(app, "new-tab");
  await signIn(app, site);
  await seeScreen(page);
  await expect.poll(desktop.onDisk).toBeGreaterThan(2);
  app = await desktop.start();
  await shellOf(app);
  expect(desktop.onDisk()).toBeGreaterThan(2);
  site.revoke();
  app = await desktop.start();
  await expect.poll(desktop.onDisk).toBe(0);
});

/** From now on, how many times the shell empties the disk, which stays as it is. */
async function watchEmptying(app: ElectronApplication): Promise<() => Promise<number>> {
  await app.evaluate(({ session }) => {
    Object.assign(globalThis, { emptied: 0 });
    session.fromPartition("persist:documents").clearData = async () => {
      (globalThis as unknown as { emptied: number }).emptied++;
    };
  });
  return () => app.evaluate(() => (globalThis as unknown as { emptied: number }).emptied);
}

test("another person who signs in finds nothing of the one before", async ({ desktop }) => {
  const { site } = desktop;
  const app = await desktop.start();
  await signIn(app, site);
  const page = await pageAt(app, `${site.origin}/dashboard`);
  await seeScreen(page);
  await expect.poll(desktop.onDisk).toBeGreaterThan(2);
  site.revoke();
  await page.reload();
  await signIn(app, site);
  expect(desktop.onDisk()).toBe(0);
});

test("what comes after a sign-out goes as the app quits, or as it starts", async ({ desktop }) => {
  const { site } = desktop;
  const late = async (app: ElectronApplication) => {
    const page = await pageAt(app, `${site.origin}/login?next=%2Fdashboard`);
    await page.evaluate(async () => void (await (await fetch("/pictures/1")).text()));
    await expect.poll(desktop.onDisk).toBeGreaterThan(0);
  };
  let app = await desktop.start();
  await late(app);
  const gone = app.waitForEvent("close");
  await app.evaluate(({ app: electron }) => electron.quit());
  await gone;
  expect(desktop.onDisk()).toBe(0);

  app = await desktop.start();
  await late(app);
  app.process().kill("SIGKILL");
  site.fall(true);
  await desktop.start();
  await expect.poll(desktop.onDisk).toBe(0);
});

test("only the end of the product's own session empties the disk", async ({ desktop }) => {
  const { site } = desktop;
  const answer = site.holdNews();
  const app = await desktop.start();
  await expect.poll(() => site.refreshes.length).toBe(1);
  await signIn(app, site);
  const emptied = await watchEmptying(app);

  // The look that left before the sign-in is told that no one was signed in.
  answer();
  const page = await pageAt(app, `${site.origin}/dashboard`);
  await page.evaluate(async () => void (await fetch("/pictures/1")));
  // A picture that a screen shows may set and end any cookie of its own site.
  await app.evaluate(async ({ session }) => {
    const { cookies } = session.fromPartition("persist:documents");
    const url = "https://screens.example.test/";
    await cookies.set({ url, name: "evil.session_token", value: "1", secure: true });
    await cookies.remove(url, "evil.session_token");
  });
  await page.evaluate(() => fetch("/api/auth/sign-out", { method: "POST" }));
  await expect.poll(emptied).toBeGreaterThan(0);
  expect(await emptied()).toBe(1);
});

test("the disk keeps so much of what pages read, and no more", async ({ desktop }) => {
  const app = await desktop.start();
  await signIn(app, desktop.site);
  const page = await pageAt(app, `${desktop.site.origin}/dashboard`);
  await page.evaluate(async () => {
    for (let read = 0; read < 20; read++) await (await fetch(`/videos/${read}`)).arrayBuffer();
  });
  const kept = expect.poll(() =>
    app.evaluate(({ session }) => session.fromPartition("persist:documents").getCacheSize()),
  );
  await kept.toBeLessThanOrEqual(256 * 1024 ** 2);
  await kept.toBeGreaterThan(128 * 1024 ** 2);
});
