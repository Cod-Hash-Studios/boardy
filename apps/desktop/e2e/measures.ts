import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { expectOk, signIn } from "@app/tooling/accounts";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { z } from "zod";
import { askToSignIn, choose, comeBack, shellOf, watchBrowser } from "./desktop";
import { command, launch, type Start } from "./launch";

/** A preview that runs with its demo people (`bun run preview --fresh --seed`). */
const ORIGIN = new URL(process.env.BOARDY_DESKTOP_ORIGIN ?? "http://localhost:4420").origin;
const OWNER = { email: "owner@example.com", code: "123456" };
const BOARD = "Maquettes app";
const SHELL = "boardy-shell:";

const TIMES = 5;
const middle = (values: number[]) =>
  Math.round(values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN);

// Run in a page, on the machine's clock: the times of two pages are compared.

const painted = () =>
  new Promise<number>((done) => {
    new PerformanceObserver((seen) => {
      const [first] = seen.getEntriesByName("first-contentful-paint");
      if (first) done(performance.timeOrigin + first.startTime);
    }).observe({ type: "paint", buffered: true });
  });

const drawn = () =>
  new Promise<number>((done) => {
    const look = () => {
      const ready =
        document.querySelector("[data-board-canvas] canvas") &&
        !document.querySelector("[data-board-loading]");
      if (ready) done(performance.timeOrigin + performance.now());
      else requestAnimationFrame(look);
    };
    look();
  });

/** The second frame after it is shown: the first is then on the screen. */
const shown = () =>
  new Promise<number>((done) => {
    const frame = () => done(performance.timeOrigin + performance.now());
    document.onvisibilitychange = () => {
      if (!document.hidden) requestAnimationFrame(() => requestAnimationFrame(frame));
    };
  });

const changeTab = () => {
  document.querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')?.click();
  return performance.timeOrigin + performance.now();
};

const targets = z.object({ url: z.string(), webSocketDebuggerUrl: z.url() }).array();
const reply = z.object({ result: z.object({ result: z.object({ value: z.number() }) }) });

/** Started and asked without Playwright, which starts late and keeps a hidden tab drawing. */
async function startAlone(start: Start) {
  const { executablePath, args, env } = command(start);
  const at = Date.now();
  const child = spawn(executablePath, ["--remote-debugging-port=0", ...args], {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let port: string | undefined;
  for await (const line of createInterface(child.stderr)) {
    port = /listening on ws:\/\/[^/]+:(\d+)/.exec(line)?.[1];
    if (port) break;
  }
  const pageOf = async (address: string) => {
    const open = targets.parse(await (await fetch(`http://127.0.0.1:${port}/json`)).json());
    return open.find(({ url }) => url.startsWith(address));
  };
  const askOnce = async (address: string, question: () => number | Promise<number>) => {
    const page = await pageOf(address);
    if (!page) return null;
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await once(socket, "open");
    const answer = once(socket, "message");
    const params = { expression: `(${question})()`, awaitPromise: true, returnByValue: true };
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params }));
    const [{ data }] = await answer;
    socket.close();
    // None from a page left meanwhile for the one it loads.
    return reply.safeParse(JSON.parse(data)).data?.result.result.value ?? null;
  };
  return {
    at,
    ask: async (address: string, question: () => number | Promise<number>): Promise<number> => {
      for (;;) {
        const answer = await askOnce(address, question);
        if (answer !== null) return answer;
        await new Promise((later) => setTimeout(later, 20));
      }
    },
    stop: async () => {
      child.kill();
      await once(child, "exit");
    },
  };
}

/**
 * What every process of the app holds in memory, in megabytes, once what it reads ahead is in: a
 * page of memory two of them share counts twice.
 */
async function memory(app: ElectronApplication): Promise<number> {
  let before = 0;
  for (;;) {
    const held = await app.evaluate(({ app: electron }) =>
      electron.getAppMetrics().map(({ memory }) => memory.workingSetSize),
    );
    const now = Math.round(held.reduce((sum, one) => sum + one, 0) / 1024);
    if (Math.abs(now - before) < now / 50) return now;
    before = now;
    await new Promise((later) => setTimeout(later, 2000));
  }
}

test("what the app costs", async () => {
  const data = test.info().outputPath("data");
  mkdirSync(data, { recursive: true });
  const program: string = createRequire(import.meta.url)("electron");
  const start: Start = { program, origin: ORIGIN, data, shown: true };

  const app = await launch(start);
  const shell = await shellOf(app);
  const request = await askToSignIn(shell, await watchBrowser(app), ORIGIN);
  const owner = await signIn(ORIGIN, OWNER.email, OWNER.code);
  const agreed = await expectOk(owner.send("POST", "/api/auth/desktop/authorize", request));
  await comeBack(app, z.object({ redirectTo: z.string() }).parse(await agreed.json()).redirectTo);
  await expect(shell.locator("#panel")).toBeHidden();
  const home = app.windows().find((page) => page !== shell) as Page;
  await home.waitForURL((address) => address.origin === ORIGIN);
  await home.evaluate(painted);
  const alone = await memory(app);

  const found = await expectOk(owner.send("GET", `/api/v1/boards?q=${encodeURIComponent(BOARD)}`));
  const boards = z.object({ data: z.object({ id: z.uuid() }).array().min(1) });
  const board = `${ORIGIN}/boards/${boards.parse(await found.json()).data[0]?.id}`;
  const open = async () => {
    // Before it is asked: a poll would find the page late.
    const opened = app.waitForEvent("window");
    const asked = await home.evaluate((address) => {
      window.open(address);
      return performance.timeOrigin + performance.now();
    }, board);
    const page = await opened;
    await page.waitForURL(board, { waitUntil: "commit" });
    return (await page.evaluate(drawn)) - asked;
  };
  const first = await open();
  const both = await memory(app);
  const again: number[] = [];
  for (let time = 0; time < TIMES; time++) {
    await choose(app, "close-tab");
    await expect(shell.getByRole("tab")).toHaveCount(1);
    again.push(await open());
  }
  const drawing = await app.evaluate(
    ({ app: electron }) => electron.getGPUFeatureStatus().gpu_compositing,
  );
  await app.close();

  const starts = { strip: [] as number[], page: [] as number[] };
  const changes: number[] = [];
  for (let time = 0; time < TIMES; time++) {
    const run = await startAlone(start);
    starts.page.push((await run.ask(board, painted)) - run.at);
    starts.strip.push((await run.ask(SHELL, painted)) - run.at);
    if (time === TIMES - 1) {
      const place = home.url();
      await run.ask(SHELL, changeTab);
      await run.ask(place, painted);
      for (let change = 0; change < TIMES * 2; change++) {
        const seen = run.ask(change % 2 === 0 ? board : place, shown);
        // Heard before it happens: the page's listener is set by a message of its own.
        await run.ask(change % 2 === 0 ? board : place, () => 0);
        const asked = await run.ask(SHELL, changeTab);
        changes.push((await seen) - asked);
      }
    }
    await run.stop();
  }

  const figures = [
    ["Start, to the tabs", middle(starts.strip), "ms", 1500],
    ["Start, to the board's first paint", middle(starts.page), "ms", 1500],
    ["A tab changed", middle(changes), "ms", 100],
    ["A board opened, first time", Math.round(first), "ms", null],
    ["A board opened, seen before", middle(again), "ms", 1000],
    ["Memory, the home alone", alone, "MB", null],
    ["Memory, a board beside it", both, "MB", 1500],
  ] as const;
  // A board is drawn by the graphics card: without one, its figures say little of a person's machine.
  if (drawing !== "enabled") console.log("No graphics card: the processor draws the boards");
  for (const [what, value, unit, target] of figures) {
    const aim = target ? `   target ${target}${value > target ? ", over" : ""}` : "";
    console.log(`${what.padEnd(36)}${String(value).padStart(6)} ${unit}${aim}`);
  }
});
