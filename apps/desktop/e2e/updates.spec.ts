import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type ElectronApplication, expect } from "@playwright/test";
import { choose, type Desktop, shellOf, signIn, test } from "./desktop";

/**
 * Windows' updates, walked on Linux: the updater is the one a Windows build runs, and a stand-in
 * answers for PowerShell, which reads a file's signature. On a Mac the system reads it.
 */
test.skip(process.platform !== "linux", "a stand-in of PowerShell runs on Linux alone");

const PUBLISHER = "CN=Example Ltd, O=Example Ltd, C=GB";
const INSTALLER = "Boardy-9.0.0-x64.exe";

/** Writes what it was started with, as its only act. */
const INSTALLS = `#!/bin/sh\necho "$@" > "$HOME/installed"\n`;

/** The product's feed, holding one next version. */
async function startFeed() {
  const sha512 = createHash("sha512").update(INSTALLS).digest("base64");
  const latest = `version: 9.0.0
files:
  - url: ${INSTALLER}
    sha512: ${sha512}
    size: ${INSTALLS.length}
path: ${INSTALLER}
sha512: ${sha512}
releaseDate: '2026-12-23T00:00:00.000Z'
`;
  let fetched = 0;
  const machines = new Set<unknown>();
  const server = createServer((request, response) => {
    machines.add(request.headers["x-user-staging-id"]);
    if (request.url?.includes(".yml")) return response.end(latest);
    if (!request.url?.endsWith(INSTALLER)) return response.writeHead(404).end();
    fetched++;
    return response.end(INSTALLS);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    fetched: () => fetched,
    machines: () => [...machines],
    stop: () => server.close(),
  };
}

interface Signed {
  readonly by: string;
  readonly version: string;
}

/** A folder of Windows whose PowerShell says this of any file, or fails. */
function standInFor(signed: Signed | null): string {
  const windows = test.info().outputPath("windows");
  const folder = join(windows, "System32/WindowsPowerShell/v1.0");
  mkdirSync(folder, { recursive: true });
  const does = signed ? `printf '%s\\r\\n' '${signed.by}' '${signed.version}'` : "exit 1";
  writeFileSync(join(folder, "powershell.exe"), `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  return windows;
}

const home = () => test.info().outputPath("home");
const waiting = () => join(home(), ".cache/boardy-updater/pending");

async function startSigned(desktop: Desktop, feed: string, signed: Signed | null) {
  mkdirSync(home(), { recursive: true });
  const file = test.info().outputPath("app-update.yml");
  writeFileSync(
    file,
    `provider: generic\nurl: ${feed}\npublisherName:\n  - "${PUBLISHER}"\nupdaterCacheDirName: boardy-updater\n`,
  );
  return desktop.start({
    env: { BOARDY_DESKTOP_UPDATES: file, HOME: home(), SystemRoot: standInFor(signed) },
  });
}

const offered = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => Boolean(Menu.getApplicationMenu()?.getMenuItemById("restart")));

test("an update signed by the publisher is put in place as the app restarts", async ({
  desktop,
}) => {
  const feed = await startFeed();
  const app = await startSigned(desktop, feed.url, { by: PUBLISHER, version: "9.0.0" });
  await signIn(app, desktop.site);
  await expect.poll(() => offered(app)).toBe(true);
  expect(existsSync(join(home(), "installed"))).toBe(false);
  chmodSync(join(waiting(), INSTALLER), 0o755);
  const gone = app.waitForEvent("close");
  await choose(app, "restart");
  await gone;
  await expect.poll(() => existsSync(join(home(), "installed"))).toBe(true);
  expect(readFileSync(join(home(), "installed"), "utf8")).toBe("--updated /S --force-run\n");
  // The updater would send a number of its own for each machine.
  expect(feed.machines()).toEqual(["none"]);
  feed.stop();
});

for (const [what, signed] of [
  ["signed by another", { by: "CN=Example Ltd, O=Another Firm, C=GB", version: "9.0.0" }],
  ["older than the feed says", { by: PUBLISHER, version: "0.0.1" }],
  ["whose signature nothing can read", null],
] as const)
  test(`an update ${what} is thrown away`, async ({ desktop }) => {
    const feed = await startFeed();
    const app = await startSigned(desktop, feed.url, signed);
    await shellOf(app);
    await expect.poll(feed.fetched).toBeGreaterThan(0);
    // Written there under another name, until its signature is read.
    await expect.poll(() => readdirSync(waiting())).toEqual([]);
    expect(await offered(app)).toBe(false);
    feed.stop();
  });
