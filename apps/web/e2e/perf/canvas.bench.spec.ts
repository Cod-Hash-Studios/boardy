import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { type Browser, type CDPSession, expect, type Page, test } from "@playwright/test";
import { placeholderPage } from "../../src/modules/boards/engine/placeholder-page";
import type { Shape } from "./canvas-page";
import type { HandGesture, Held } from "./hand-page";

/**
 * What the board costs a frame as it is looked at, and as a hand moves what it holds. Two versions
 * are compared by a run of each, in turn, in the same minutes: a loaded machine slows both alike.
 *
 *   cd apps/web && BOARD_BENCH=1 bunx playwright test -c e2e/perf/playwright.config.ts canvas
 *
 * One of them refuses rather than tells: a frame's work close up, on a board and on the same fifty
 * times over. Both are measured on the machine that runs it, so it holds on a slow one as on a fast.
 *
 * `BOARD_BENCH_SHAPES` names a file of real boards' geometry, `{ name: Shape }`; without it, one
 * page made up at the product's size. `BOARD_BENCH_ARRIVALS` asks for that many screens arriving,
 * one a second, on the first of them.
 */

const SHAPES = process.env.BOARD_BENCH_SHAPES;
const ONLY = process.env.BOARD_BENCH_ONLY?.split(",");
const ROUNDS = Number(process.env.BOARD_BENCH_ROUNDS ?? 2);
const ARRIVALS = Number(process.env.BOARD_BENCH_ARRIVALS ?? 0);
const PICTURES = 24;
/** What a frame's work may grow by on a board fifty times as large, the same things in view. */
const GROWTH = 2;
const WEB = join(import.meta.dirname, "../..");
/** The board's pages and its worker, bundled alone, each by its name. */
const ENTRIES = [
  "e2e/perf/canvas-page.ts",
  "e2e/perf/hand-page.ts",
  "src/modules/boards/canvas/tile.worker.ts",
];
const TYPES: Readonly<Record<string, string>> = {
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** The board alone in the window, under the tokens it reads. */
const indexFor = (script: string) => `<!doctype html><meta charset="utf-8"><style>
:root{--backdrop:#f4f3f1;--background:#fff;--foreground:#111;--card:#fbfaf7;--info:#5b3df5;--info-foreground:#fff;--muted-foreground:#6b6b6b;--board-level-1:#fff;--board-level-2:#fbfaf7;--board-level-3:#f4f3f1;--board-level-4:#e9e7e2;--font-sans:system-ui,sans-serif}
html,body{margin:0;height:100%;overflow:hidden;font-family:var(--font-sans);background:var(--backdrop)}#board{position:fixed;inset:0;background:var(--backdrop)}
</style><div id="board"></div><script type="module" src="${script}"></script>`;
/** A screen that says of itself what the script served with every one does: there, then painted. */
const SCREEN = `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:15px system-ui;background:#faf9f6;padding:54px 20px}.c{height:300px;border-radius:22px;background:#a5d8ff}</style><h1>Screen</h1><div class="c"></div><script>
addEventListener("message", ({ ports: [port] }) => {
  if (!port) return;
  const said = (n) => port.postMessage({ v: 1, type: "painted", n });
  port.onmessage = ({ data }) => {
    if (data.type === "paint") requestAnimationFrame(() => requestAnimationFrame(() => said(data.n)));
  };
});
parent.postMessage({ type: "boardy:ready" }, "*");
</script>`;

function shapes(): Record<string, Shape> {
  if (SHAPES) return JSON.parse(readFileSync(SHAPES, "utf8"));
  return { placeholder: madeUp(500, 660) };
}

/** A page of the product's kind, as large as asked. */
function madeUp(screens: number, sections: number): Shape {
  const page = placeholderPage({ screens, sections });
  const nodes = [...page.nodes.values()];
  const at = (id: string | null) => nodes.findIndex((node) => node.id === id);
  return {
    frames: nodes.map(({ x, y, w, h, parentId }) => [x, y, w, h, at(parentId)]),
    screens: [...page.screens.values()].map(({ x, y, w, h, parentId }) => [
      x,
      y,
      w,
      h,
      at(parentId),
    ]),
    objects: [],
  };
}

/** The page `times` over, side by side and out of sight of one another: its midst is the page's own. */
function repeated(page: Shape, times: number): Shape {
  const wide = 2 * Math.max(...page.frames.map(([x, , w]) => x + w));
  const each = Array.from({ length: times }, (_, turn) => turn);
  const again = (boxes: Shape["screens"]) =>
    each.flatMap((turn) =>
      boxes.map(([x, y, w, h, parent]): Shape["screens"][number] => [
        x + turn * wide,
        y,
        w,
        h,
        parent < 0 ? parent : parent + turn * page.frames.length,
      ]),
    );
  return { frames: again(page.frames), screens: again(page.screens), objects: [] };
}

let server: Server;
/** Where the bundle is written, for the time of the bench. */
let bundled = "";
let origin = "";
const missing = new Set<string>();
let shape: Shape | undefined;
const pictures = new Map<string, Buffer>();

function bundle(): void {
  bundled = mkdtempSync(join(tmpdir(), "board-bench-"));
  execFileSync(
    "bun",
    [
      "build",
      ...ENTRIES,
      "--entry-naming=[name].[ext]",
      "--outdir",
      bundled,
      "--target=browser",
      "--format=esm",
      "--splitting",
      "--minify",
      "--define",
      'process.env.NODE_ENV="production"',
    ],
    { cwd: WEB, stdio: "pipe" },
  );
}

/** A local address, which a browser trusts with WebGPU, and a worker reads without the test's help. */
function serve(): Promise<void> {
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const send = (type: string, body: string | Buffer) =>
      response.writeHead(200, { "content-type": type, "cache-control": "max-age=600" }).end(body);
    if (pathname === "/") return send("text/html", indexFor("/canvas-page.js"));
    if (pathname === "/hand") return send("text/html", indexFor("/hand-page.js"));
    if (pathname === "/shape.json") return send("application/json", JSON.stringify(shape));
    if (pathname.startsWith("/screens/")) return send("text/html", SCREEN);
    const picture = pictures.get(pathname);
    if (picture) return send("image/webp", picture);
    // The board's code, and the faces it writes in.
    const file = [bundled, join(WEB, "public")]
      .map((root) => join(root, pathname))
      .find(existsSync);
    const type = TYPES[extname(pathname)];
    if (file && type) return send(type, readFileSync(file));
    if (pathname === "/favicon.ico") return response.writeHead(204).end();
    missing.add(pathname);
    return response.writeHead(404).end();
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => {
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      done();
    }),
  );
}

/** The images a board keeps of a screen, at their three widths, as heavy to decode as a page's. */
async function drawPictures(page: Page): Promise<void> {
  for (const width of [192, 640, 1280]) {
    const drawn = await page.evaluate(
      async ([across, count]) => {
        const urls: string[] = [];
        for (let seed = 0; seed < count; seed++) {
          const canvas = document.createElement("canvas");
          canvas.width = across;
          canvas.height = Math.round(across * 2.16);
          const ink = canvas.getContext("2d");
          if (!ink) throw new Error("no 2D canvas");
          const unit = across / 390;
          ink.scale(unit, unit);
          ink.fillStyle = `hsl(${seed * 15} 60% 92%)`;
          ink.fillRect(0, 0, 390, 844);
          for (let row = 0; row < 40; row++) {
            ink.fillStyle = `hsl(${(seed * 15 + row * 9) % 360} 55% ${40 + (row % 5) * 8}%)`;
            ink.fillRect(20, 20 + row * 20, 90 + ((row * 53 + seed * 17) % 260), 12);
          }
          urls.push(canvas.toDataURL("image/webp", 0.9));
        }
        return urls;
      },
      [width, PICTURES] as const,
    );
    for (const [index, url] of drawn.entries())
      pictures.set(
        `/pictures/${width}/${index}.webp`,
        Buffer.from(url.slice(url.indexOf(",") + 1), "base64"),
      );
  }
}

/** What a gesture cost, each figure by its name. */
type Figures = Readonly<Record<string, number>>;

async function visited(browser: Browser, path: string) {
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${origin}${path}`);
  await page
    .waitForFunction(() => Boolean(window.__trial ?? window.__hand), null, { timeout: 60_000 })
    .catch((error: unknown) => {
      throw new Error(`${path} never opened: ${errors.join(" | ") || String(error)}`);
    });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  return { page, cdp, errors, close: () => context.close() };
}

async function opened(browser: Browser) {
  const board = await visited(browser, "/");
  await board.page.waitForFunction(() => window.__trial?.pending() === 0, null, {
    timeout: 60_000,
  });
  await board.page.waitForTimeout(2500);
  return board;
}

/** The main thread's time in these, in milliseconds. */
const spentOn =
  (...counted: readonly string[]) =>
  async (cdp: CDPSession) => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const seconds = metrics.filter(({ name }) => counted.includes(name));
    return seconds.reduce((sum, { value }) => sum + value, 0) * 1000;
  };
const busy = spentOn("TaskDuration");
/** Script, style and layout: what the board itself does, however long the graphics take. */
const worked = spentOn("ScriptDuration", "RecalcStyleDuration", "LayoutDuration");

const GESTURES = ["pan the whole page", "zoom in and out", "pan close up"] as const;
type GestureName = (typeof GESTURES)[number];

/** The main thread's time a frame, the board's own within it, the waits between two frames, in milliseconds, and their pace. */
async function play(page: Page, cdp: CDPSession, gesture: GestureName): Promise<Figures> {
  // Where it starts, at rest first: what it needs there is there, its live pages too.
  await page.evaluate(move, { gesture, ms: 0 });
  await page.waitForTimeout(1200);
  const [before, begun] = [await busy(cdp), await worked(cdp)];
  const waits = await page.evaluate(move, { gesture, ms: 3000 });
  const [spent, work] = [(await busy(cdp)) - before, (await worked(cdp)) - begun];
  const sorted = [...waits].sort((a, b) => a - b);
  return {
    main: spent / waits.length,
    work: work / waits.length,
    p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
    worst: sorted.at(-1) ?? 0,
    fps: (1000 * waits.length) / waits.reduce((sum, wait) => sum + wait, 0),
  };
}

/** Runs in the page: the gesture over `ms`, a step a frame; answers the time between frames. */
function move({ gesture, ms }: { gesture: GestureName; ms: number }): Promise<number[]> {
  const trial = window.__trial;
  if (!trial) throw new Error("no board");
  const { whole, midst } = trial;
  const at = (part: number) => {
    const turn = part * 2 * Math.PI;
    if (gesture === "pan the whole page") {
      const zoom = whole.zoom * 1.8;
      trial.look(
        whole.x + (400 / zoom) * Math.sin(turn),
        whole.y + (250 / zoom) * Math.sin(2 * turn),
        zoom,
      );
    } else if (gesture === "zoom in and out") {
      const near = Math.min(1, 400 / midst.w);
      trial.look(
        midst.x,
        midst.y,
        whole.zoom * (near / whole.zoom) ** (1 - Math.abs(2 * part - 1)),
      );
    } else {
      const zoom = Math.min(0.7, 300 / midst.w);
      trial.look(midst.x + (900 / zoom) * Math.sin(turn), midst.y, zoom);
    }
  };
  return new Promise((done) => {
    const waits: number[] = [];
    let start = 0;
    let last = 0;
    const frame = (now: number) => {
      if (start) waits.push(now - last);
      else start = now;
      last = now;
      at(ms === 0 ? 0 : Math.min(1, (now - start) / ms));
      if (now - start >= ms) done(waits);
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

const middleOf = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] ?? Number.NaN;
const told = (value: number) => Math.round(value * 10) / 10;

/** Each figure's median over the rounds, and how far they spread. */
function tell(all: ReadonlyMap<string, readonly Figures[]>): void {
  const rows = [...all].map(([name, rounds]) => {
    const figures = Object.keys(rounds[0] ?? {}).map((figure) => {
      const each = rounds.map((one) => one[figure] ?? Number.NaN);
      return [
        figure,
        `${told(middleOf(each))} (${told(Math.min(...each))} to ${told(Math.max(...each))})`,
      ];
    });
    return [name, Object.fromEntries(figures)];
  });
  console.table(Object.fromEntries(rows));
}

test.describe("the board's cost", () => {
  test.skip(!process.env.BOARD_BENCH, "the bench runs when BOARD_BENCH asks for it");

  test.beforeAll(async ({ browser }) => {
    bundle();
    await serve();
    const page = await browser.newPage();
    await drawPictures(page);
    await page.close();
  });
  test.afterAll(() => {
    server?.close();
    if (bundled) rmSync(bundled, { recursive: true, force: true });
  });

  for (const [name, each] of Object.entries(shapes())) {
    if (ONLY && !ONLY.includes(name)) continue;
    test(`${name}: ${each.screens.length} screens, ${each.frames.length} sections, ${each.objects.length} drawn`, async ({
      browser,
    }) => {
      test.setTimeout(ROUNDS * 120_000);
      shape = each;
      const all = new Map<string, Figures[]>();
      for (let round = 0; round < ROUNDS; round++) {
        const { page, cdp, errors, close } = await opened(browser);
        for (const gesture of GESTURES)
          all.set(gesture, [...(all.get(gesture) ?? []), await play(page, cdp, gesture)]);
        await close();
        expect([...missing]).toEqual([]);
        expect(errors).toEqual([]);
      }
      tell(all);
    });
  }

  test("a frame close up is no more work on a board fifty times as large", async ({ browser }) => {
    test.setTimeout(ROUNDS * 120_000);
    const page = madeUp(100, 132);
    const sizes = { "100 screens": page, "5,100 screens": repeated(page, 51) };
    const all = new Map<string, Figures[]>();
    // In turn, in the same minutes: a machine at work slows both alike.
    for (let round = 0; round < Math.max(3, ROUNDS); round++)
      for (const [name, each] of Object.entries(sizes)) {
        shape = each;
        const { page, cdp, errors, close } = await opened(browser);
        all.set(name, [...(all.get(name) ?? []), await play(page, cdp, "pan close up")]);
        await close();
        expect(errors).toEqual([]);
      }
    tell(all);
    // The least of each: what else the machine did in the meantime only adds to it.
    const [small, large] = Object.keys(sizes).map((name) =>
      Math.min(...(all.get(name) ?? []).map(({ work = Number.NaN }) => work)),
    );
    expect((large ?? Number.NaN) / (small ?? Number.NaN)).toBeLessThan(GROWTH);
  });

  test(`${ARRIVALS} screens arrive, one a second`, async ({ browser }) => {
    test.skip(ARRIVALS === 0, "asked for by BOARD_BENCH_ARRIVALS");
    test.setTimeout(2 * (ARRIVALS * 1000 + 60_000));
    const [name, first] =
      Object.entries(shapes()).find(([key]) => !ONLY || ONLY.includes(key)) ?? [];
    shape = first;
    const { page, cdp, errors, close } = await opened(browser);
    const before = await busy(cdp);
    const took = await page.evaluate(async (count) => {
      const times: number[] = [];
      for (let index = 0; index < count; index++) {
        const start = performance.now();
        window.__trial?.arrive();
        // What it asked to be drawn is drawn in the next frame; the message comes right after it.
        await new Promise<void>((done) =>
          requestAnimationFrame(() => {
            const { port1, port2 } = new MessageChannel();
            port1.onmessage = () => done();
            port2.postMessage(null);
          }),
        );
        times.push(performance.now() - start);
        await new Promise((done) => setTimeout(done, 1000 - (performance.now() - start)));
      }
      return times;
    }, ARRIVALS);
    const spent = (await busy(cdp)) - before;
    await close();
    expect(errors).toEqual([]);
    console.log(name);
    console.table({
      "main thread ms an arrival": told(spent / ARRIVALS),
      "until drawn, median ms": told(middleOf(took)),
      "until drawn, worst ms": told(Math.max(...took)),
    });
  });

  test("hand: 700 screens and 1,000 drawings, moved by a hand as screens arrive", async ({
    browser,
  }) => {
    test.setTimeout(ROUNDS * 120_000);
    const all = new Map<string, Figures[]>();
    for (let round = 0; round < ROUNDS; round++) {
      const { page, cdp, errors, close } = await visited(browser, "/hand");
      // What the page needs from afar is there: its images, its words.
      await page.waitForTimeout(6000);
      for (const gesture of ["pan", "zoom", "section", "zone"] as const)
        for (const arrivals of [0, 3]) {
          const { moved, figures } = await hand(page, cdp, gesture, arrivals);
          const what = moved ? `drag a ${gesture}, ${moved} things` : gesture;
          const name = `${what}${arrivals ? ", screens arriving" : ""}`;
          all.set(name, [...(all.get(name) ?? []), figures]);
        }
      await close();
      expect([...missing]).toEqual([]);
      expect(errors).toEqual([]);
    }
    tell(all);
  });
});

/** As many frames before a change and after it, so that both play one gesture. */
const HAND_FRAMES = 90;

/**
 * A gesture, or the drag of what is named, `arrivals` screens coming in as it goes: how many things
 * it moves, what the main thread does a frame (`worked`) and the script's time in one frame, in milliseconds.
 */
async function hand(
  page: Page,
  cdp: CDPSession,
  what: "pan" | "zoom" | Held,
  arrivals: number,
): Promise<{ moved: number; figures: Figures }> {
  const [gesture, held]: [HandGesture, Held | null] =
    what === "pan" || what === "zoom" ? [what, null] : ["drag", what];
  const moved = held ? await page.evaluate((one) => window.__hand?.hold(one) ?? 0, held) : 0;
  if (held) await page.waitForTimeout(1000);
  await page.evaluate((of) => window.__hand?.gestures[of](0), gesture);
  await page.waitForTimeout(1200);
  // Held by a corner, the selection would be resized, which is another cost.
  const cursor = await page.evaluate(() => document.getElementById("board")?.style.cursor);
  expect(cursor).not.toContain("resize");
  const before = await worked(cdp);
  const frames = await page.evaluate(
    async ([of, comings, count]) => {
      const board = window.__hand;
      if (!board) throw new Error("no board");
      board.frames.length = 0;
      await new Promise<void>((done) => {
        let frame = 0;
        // Between two frames, as a browser hands a pointer's events over: the next one draws them.
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          board.gestures[of](++frame / count);
          if (comings > 0 && frame % Math.floor(count / comings) === 5) board.arrive();
          requestAnimationFrame(() => (frame < count ? port2.postMessage(null) : done()));
        };
        port2.postMessage(null);
      });
      return board.frames.slice();
    },
    [gesture, arrivals, HAND_FRAMES] as const,
  );
  const work = (await worked(cdp)) - before;
  await page.evaluate(() => window.__hand?.letGo());
  await page.waitForTimeout(300);
  const sorted = [...frames].sort((a, b) => a - b);
  const quantile = (part: number) => sorted[Math.floor((sorted.length - 1) * part)] ?? Number.NaN;
  return {
    moved,
    figures: {
      work: work / HAND_FRAMES,
      p50: quantile(0.5),
      p95: quantile(0.95),
      worst: quantile(1),
    },
  };
}
