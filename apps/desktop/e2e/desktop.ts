import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { desktopRequestSchema, desktopReturnAddress } from "@app/types/modules/auth/desktop";
import { test as base, type ElectronApplication, expect, type Page } from "@playwright/test";
import { command, launch, quietElectron, type Start } from "./launch";
import { SEEN, type Site, startSite } from "./site";

/** The app and its stand-in of the site, closed as the test ends. */
export interface Desktop {
  readonly site: Site;
  /** Starts the app, again after a first: its data is found again. */
  start(options?: Pick<Partial<Start>, "shown" | "env">): Promise<ElectronApplication>;
  /** Starts it a second time beside the first, as the system does to hand it a link. */
  startAgain(link: string): void;
  /** How many files of the app's data hold a screen the person has seen. */
  onDisk(): number;
}

export const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ browserName: _ }, use, info) => {
    const folder = info.outputPath();
    const data = join(folder, "data");
    mkdirSync(data, { recursive: true });
    const program = quietElectron(folder);
    const site = await startSite();
    let app: ElectronApplication | undefined;
    await use({
      site,
      start: async ({ shown = false, env } = {}) => {
        await app?.close();
        app = await launch({ program, origin: site.origin, data, shown, env });
        return app;
      },
      startAgain: (link) => {
        const { args, env } = command({ program, origin: site.origin, data, shown: false });
        spawnSync(program, [...args, link], { env, timeout: 15_000 });
      },
      onDisk: () =>
        spawnSync("grep", ["-rla", SEEN, data], { encoding: "utf8" })
          .stdout.split("\n")
          .filter(Boolean).length,
    });
    await app?.close();
    site.stop();
  },
});

/** Stands in for the system's browser: what it was asked to open, kept in the main process. */
export async function watchBrowser(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = async (address) => {
      opened.push(address);
    };
  });
  return () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
}

export const comeBack = (app: ElectronApplication, address: string) =>
  app.evaluate(({ app: electron }, link) => {
    electron.emit("open-url", { preventDefault() {} }, link);
  }, address);

export const choose = (app: ElectronApplication, item: string) =>
  app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.click(), item);

export async function pageAt(app: ElectronApplication, address: string): Promise<Page> {
  await expect.poll(() => app.windows().map((page) => page.url())).toContain(address);
  return app.windows().find((page) => page.url() === address) as Page;
}

export const shellOf = (app: ElectronApplication) => pageAt(app, "boardy-shell://shell/index.html");

/** Presses the panel's button, and answers what the browser was asked to open for it. */
export async function askToSignIn(shell: Page, browser: () => Promise<string[]>, origin: string) {
  const asked = (await browser()).length;
  await shell.locator("#panel-action").click();
  await expect.poll(browser).toHaveLength(asked + 1);
  const page = new URL((await browser()).at(-1) ?? "");
  expect(page.origin + page.pathname).toBe(`${origin}/desktop/authorize`);
  return desktopRequestSchema.parse(Object.fromEntries(page.searchParams));
}

/** From the panel to the document, the person agreeing at once in their browser. */
export async function signIn(app: ElectronApplication, site: Site): Promise<void> {
  const shell = await shellOf(app);
  const request = await askToSignIn(shell, await watchBrowser(app), site.origin);
  const code = "c".repeat(43);
  site.agree(code, request.codeChallenge);
  await comeBack(app, desktopReturnAddress(code, request.state));
  await expect(shell.locator("#panel")).toBeHidden();
}
