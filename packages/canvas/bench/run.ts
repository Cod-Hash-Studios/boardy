/**
 * The engine's figures, the board bare, then at work (`dress.ts`) at the count it must hold best: a pan from afar, a zoom from the whole board to one screen and back, the same
 * zoom again, a pan close up. Without a window: nothing opens on the screen or takes its focus.
 */
import { execFileSync } from "node:child_process";
import { type Browser, chromium, type Page } from "@playwright/test";
import type { Backend } from "../src/render/gpu";
import type { Trial } from "./page";
import { serveTrial } from "./serve";

const BOARDS = [
  { count: 1000, objects: 0, dressed: false },
  { count: 1000, objects: 0, dressed: true },
  { count: 5000, objects: 0, dressed: false },
  { count: 100, objects: 1000, dressed: false },
  { count: 100, objects: 5000, dressed: false },
];
const GESTURE_MS = 2500;

type Gesture = "pan afar" | "zoom" | "zoom again" | "pan close" | "drag";
const GESTURES: readonly Gesture[] = ["pan afar", "zoom", "zoom again", "pan close"];

declare global {
  interface Window {
    trial?: Trial;
  }
}

const trial = await serveTrial();
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  // The display's density, never a page's emulated one: its live pages are then painted in part.
  args: ["--enable-unsafe-webgpu", "--force-device-scale-factor=2", "--window-size=1440,900"],
});
try {
  const rows: Record<string, string | number>[] = [];
  for (const board of BOARDS) {
    // The canvas of a machine with no GPU has no bar to hold.
    for (const backend of ["webgpu", "webgl"] as const)
      rows.push(...(await measure(browser, board, backend)));
  }
  console.table(rows);
} finally {
  await browser.close();
  await trial.stop();
}

async function measure(
  from: Browser,
  { count, objects, dressed }: (typeof BOARDS)[number],
  backend: Backend,
) {
  const context = await from.newContext({ viewport: null });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(
    `${trial.url}?gpu=${backend}&screens=${count}&objects=${objects}${dressed ? "&dressed" : ""}`,
  );
  await settled(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  const taskSeconds = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return metrics.find(({ name }) => name === "TaskDuration")?.value ?? Number.NaN;
  };
  const rows = [];
  for (const gesture of objects > 0 ? [...GESTURES, "drag" as const] : GESTURES) {
    const before = await taskSeconds();
    const { intervals, drawn } = await page.evaluate(play, {
      gesture,
      ms: GESTURE_MS,
      look: false,
    });
    const thread = ((await taskSeconds()) - before) * 1000;
    // Counting what is blurred looks at every screen: played apart, so that it weighs on no figure.
    const again =
      gesture === "zoom again"
        ? await page.evaluate(play, { gesture, ms: GESTURE_MS, look: true })
        : null;
    await settled(page);
    const elapsed = intervals.reduce((sum, interval) => sum + interval, 0);
    const refresh = quantile(intervals, 0.5);
    rows.push({
      screens: count,
      objects,
      board: dressed ? "at work" : "bare",
      gpu: backend,
      gesture,
      "thread ms/frame": round(thread / intervals.length),
      "draw p50": round(quantile(drawn, 0.5)),
      "draw p95": round(quantile(drawn, 0.95)),
      "draw max": round(quantile(drawn, 1)),
      fps: round((intervals.length * 1000) / elapsed),
      late: intervals.filter((interval) => interval > 1.5 * refresh).length,
      "blurred at worst": again?.blurred ?? "",
      "images MB": await page.evaluate(() => (window.trial?.board.images.memory ?? 0) / 2 ** 20),
      "GPU process MB": await gpuMemory(from),
    });
  }
  await context.close();
  if (errors.length > 0) throw new Error(errors.join("\n"));
  return rows;
}

/** In the page: plays a gesture frame by frame. */
async function play({ gesture, ms, look }: { gesture: Gesture; ms: number; look: boolean }) {
  const { trial: at } = window;
  if (!at) throw new Error("The trial never started");
  const { board, drawn, drawings } = at;
  // One of each kind, dragged with the whole board in view.
  const dragged = gesture === "drag" ? drawings.slice(0, 8) : [];
  const cameraAt = (part: number) => {
    if (gesture === "pan afar") return { x: -200 + part * 20_000, y: part * 8000, zoom: 0.1 };
    if (gesture === "drag") return { x: -200, y: -200, zoom: 0.1 };
    if (gesture === "pan close") return { x: part * 12_000, y: 400, zoom: 0.6 };
    // From the whole board to one screen and back, about a point of the board.
    const zoom = 0.04 * 25 ** Math.sin(part * Math.PI);
    return { x: 6000 - innerWidth / 2 / zoom, y: 5000 - innerHeight / 2 / zoom, zoom };
  };
  board.setCamera(cameraAt(0));
  const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
  let last = await frame();
  const start = last;
  drawn.length = 0;
  const intervals: number[] = [];
  let blurred = 0;
  while (last - start < ms) {
    board.setCamera(cameraAt((last - start) / ms));
    const by = (last - start) / 10;
    board.putDrawings(
      dragged.map((one) => ({
        ...one,
        object: { ...one.object, x: one.object.x + by, y: one.object.y + by },
        ...(one.path
          ? {
              path: {
                ...one.path,
                points: one.path.points.map((p) => ({ x: p.x + by, y: p.y + by })),
              },
            }
          : {}),
      })),
    );
    const now = await frame();
    intervals.push(now - last);
    last = now;
    if (look) blurred = Math.max(blurred, board.images.blurred);
  }
  return { intervals, drawn: [...drawn], blurred };
}

async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const board = window.trial?.board;
    return board?.backend && board.images.pending === 0;
  });
}

/** What macOS counts against the browser's GPU process, its textures included. */
async function gpuMemory(from: Browser): Promise<number> {
  const cdp = await from.newBrowserCDPSession();
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  await cdp.detach();
  const gpu = processInfo.find(({ type }) => type === "GPU");
  if (!gpu) return Number.NaN;
  const report = execFileSync("/usr/bin/footprint", [String(gpu.id)], { encoding: "utf8" });
  const [, value, unit] = /phys_footprint: ([\d.]+) (KB|MB|GB)/.exec(report) ?? [];
  const scale = { KB: 1 / 1024, MB: 1, GB: 1024 }[unit ?? ""] ?? Number.NaN;
  return round(Number(value) * scale);
}

function quantile(values: readonly number[], at: number): number {
  const rising = [...values].sort((a, b) => a - b);
  return rising[Math.min(rising.length - 1, Math.floor(rising.length * at))] ?? Number.NaN;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
