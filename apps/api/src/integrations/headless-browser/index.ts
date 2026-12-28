import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import {
  type Browser,
  type BrowserContext,
  chromium,
  errors,
  type LaunchOptions,
  type Page,
  type Route,
} from "playwright-core";
import { type Fault, faultsOf } from "./faults";
import { enterMemory, megabytesOf, QUICK_PAGE_MB } from "./room";

/**
 * Headless Chromium, which draws a screen's image, a board's preview and an export. Only this folder
 * imports Playwright. A page is never let onto the network: every request it makes is answered by
 * `serve`, its drawing's resolver, and anything that does not answer is aborted, so a screen drawn
 * here loads what a visitor's browser would, and the browser itself sends nothing: a file of
 * another site is read for it by the API (`modules/screens/outside.ts`), never by the page.
 */

export interface Served {
  status: number;
  body: Uint8Array;
  headers: Record<string, string>;
}

export interface DrawRequest {
  /** The address the page opens; `serve` answers it and everything it loads. */
  url: string;
  serve: (url: string) => Promise<Served | null>;
  /** The page's size in CSS pixels. */
  width: number;
  height: number;
  /** Device pixels per CSS pixel: 2 for an export, `640 / width` for an image from afar. */
  scale: number;
  /** Whether the image takes the whole page's height, not its frame's. */
  fullPage?: boolean;
  /**
   * A page sized by its viewport: drawn this tall in one capture past a viewport of `height`, the
   * device's, so a block of `100vh` keeps the device's height; its images loaded at this height first.
   */
  whole?: number;
}

/** The scale asked, lowered so the drawing stays within `SCREEN_LIMITS.drawSide` and `drawPixels`. */
export function boundedScale(width: number, height: number, scale: number): number {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const { drawSide, drawPixels } = SCREEN_LIMITS;
  return Math.min(scale, drawSide / w, drawSide / h, Math.sqrt(drawPixels / (w * h)));
}

/** What a page's fonts and images, then what its scripts asked for, may take before it is drawn anyway. */
const SETTLE_TIMEOUT_MS = 5_000;
/** A page asks for nothing more this long after the last answer: a model read, the texture it names. */
const QUIET_MS = 150;

/**
 * What a page may live, all its steps together, then what its closing may take. Playwright's own
 * timeouts bound a step that waits on the page (`goto`, `waitForFunction`), never one that runs in it
 * (`evaluate`, a capture, a PDF): a page whose script loops once loaded answers none of those, ever.
 * A drawing ends at its first page that does not answer. A page recorded lives less: they wait for
 * one another. Changed by a test alone.
 */
export const PAGE_LIFE = {
  withinMs: 50_000,
  recordMs: 25_000,
  closeMs: 5_000,
  /** What a step that waits on the page may take, its load above all. */
  loadMs: 20_000,
  /** A page whose load waited this long for its files is late by who serves them, the store above all. */
  servedMs: 10_000,
  /** What a quick drawing takes at most, all its pages together: five times a simple screen's. */
  quickMs: 5_000,
  /** The same for a slow one: under its job's two minutes, past which it would be drawn again. */
  drawingMs: 90_000,
};
/** The same for an export's PDF, a page of ours laid out from 200 pictures. */
const PDF_WITHIN_MS = 300_000;

/**
 * How the browser starts. A screen is untrusted code, and the browser runs it: so it runs in
 * Chromium's own sandbox, never `--no-sandbox` (a sandbox that cannot start fails the drawing loudly,
 * images wait); its environment is empty, so no secret of the API's (`DATABASE_URL`, the auth and
 * signing secrets, the store's keys) is in its reach; and it has no way out: every request goes to a
 * proxy that answers nothing, and WebRTC sends nothing that does not pass that proxy, so a screen's
 * script opens no socket to the database, a service or the host's metadata. The stronger form, a
 * renderer of its own with no secret and no network, is the deployment's.
 */
export function launchOptions(): LaunchOptions {
  return {
    headless: true,
    chromiumSandbox: true,
    env: {},
    proxy: { server: "http://127.0.0.1:9" },
    args: [
      "--disable-dev-shm-usage",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    ],
  };
}

/**
 * A failure in words of ours. A page's own are the page's, and Playwright's name its address, which
 * opens its board to whoever reads it: neither leaves this folder (`told`).
 */
export class PageFailure extends Error {
  override name = "PageFailure";
}

/** A drawing asked to be quick is not: it is to be drawn again with no such bound. */
export class NotQuick extends Error {
  override name = "NotQuick";
}

/** What a drawing spends, all its pages together: waiting for its place, loading, capturing. */
export interface Spent {
  waitMs: number;
  loadMs: number;
  captureMs: number;
}

export const nothingSpent = (): Spent => ({ waitMs: 0, loadMs: 0, captureMs: 0 });

interface DrawingOptions {
  /**
   * Gives up its place past `PAGE_LIFE.quickMs`, or where a page of it would take more than
   * `QUICK_PAGE_MB`, and says so (`NotQuick`), so a page that takes long is drawn elsewhere.
   */
  quick?: boolean;
  /** Filled as the drawing goes, so one that fails says it too. */
  spent?: Spent;
}

/** One drawing: its browser, started at its first page, and what it spent so far. */
interface Drawing {
  browser: () => Promise<Browser>;
  close: () => Promise<void>;
  /** What its pages may take, loading and being captured, all together. */
  withinMs: number;
  quick: boolean;
  spent: Spent;
}

/** Adds to `spent` what passed since the last call. */
function counting(spent: Spent): (what: keyof Spent) => void {
  let since = performance.now();
  return (what) => {
    const now = performance.now();
    spent[what] += Math.round(now - since);
    since = now;
  };
}

/**
 * A browser of its own for one drawing, started for it and closed with it. A browser encodes its
 * images on one thread and paints its pages in one process: shared, a heavy page held every other,
 * and closing the browser of a page that loops failed its neighbours. Starting one takes less than
 * drawing the smallest screen, and nothing of one drawing outlives it, in memory or on the machine
 * (`docs/decisions/0038-each-drawing-has-a-browser-of-its-own.md`).
 */
async function drawing<T>(
  work: (one: Drawing) => Promise<T>,
  { quick = false, spent = nothingSpent() }: DrawingOptions = {},
  withinMs = Number.POSITIVE_INFINITY,
): Promise<T> {
  let started: Promise<Browser> | undefined;
  let closed: Promise<void> | undefined;
  const one: Drawing = {
    browser: () => (started ??= launched()),
    close: () => (closed ??= closing(started)),
    withinMs: quick ? PAGE_LIFE.quickMs : withinMs,
    quick,
    spent,
  };
  try {
    return await work(one);
  } finally {
    await one.close();
  }
}

function launched(): Promise<Browser> {
  return chromium.launch(launchOptions()).catch((cause: unknown) => {
    // Its words, never its class: a machine too slow to start one is no page that does not answer.
    throw new Error(cause instanceof Error ? cause.message : String(cause), { cause });
  });
}

/** Closes a browser, or a page's context, or leaves it to its end: Playwright kills what does not close. */
async function closing(opened: Promise<Browser | BrowserContext> | undefined): Promise<void> {
  const shut = async () => (await opened)?.close();
  await Promise.race([shut().catch(() => undefined), after(PAGE_LIFE.closeMs)]);
}

function after(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

/** Playwright's headless shell among a browsers' directory's entries: what a headless launch takes. */
export const holdsHeadlessShell = (entries: readonly string[]): boolean =>
  entries.some((entry) => /^chromium_headless_shell-\d+$/.test(entry));

/**
 * Whether a browser can be launched here, which the boot check warns of when not. The image holds
 * the headless shell alone (`apps/api/Dockerfile`), which `executablePath()` does not name: it
 * names the whole Chromium, which a developer's machine may hold instead.
 */
export function browserInstalled(): boolean {
  try {
    if (existsSync(chromium.executablePath())) return true;
  } catch {
    // No Chromium of Playwright's here: its headless shell is looked for.
  }
  const directories = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), ".cache", "ms-playwright"),
    join(homedir(), "Library", "Caches", "ms-playwright"),
  ];
  return directories.some((directory) => {
    if (!directory) return false;
    try {
      return holdsHeadlessShell(readdirSync(directory));
    } catch {
      return false;
    }
  });
}

/** What failed answering the page's own address, which its drawing then fails with. */
interface Failure {
  error: unknown;
}

/** What Chromium says of itself, and no page chose: which of them it was tells where to look. */
const KNOWN_FAILURES = [
  "Unable to capture screenshot",
  "Target page, context or browser has been closed",
  "Page crashed",
  "Target crashed",
  "Execution context was destroyed",
];

/** A page's failure as it may be logged and reported: with nothing of the page in it. */
function told(error: unknown, resolver: Failure): unknown {
  if (error instanceof PageFailure || (resolver.error && error === resolver.error)) return error;
  if (isTimeout(error)) return new errors.TimeoutError("The page did not answer in time");
  const words = String(error);
  return new PageFailure(
    KNOWN_FAILURES.find((known) => words.includes(known)) ?? "The page failed, in words of its own",
  );
}

async function answer(
  route: Route,
  serve: DrawRequest["serve"],
  failure: Failure,
  page: string,
): Promise<void> {
  const url = route.request().url();
  // A resolver answers a file read; a page's script that sends anything is refused here.
  if (route.request().method() !== "GET") return route.abort("blockedbyclient");
  const served = await serve(url).catch((error: unknown) => {
    if (url === page) failure.error ??= error;
    return null;
  });
  if (!served) {
    if (url === page) failure.error ??= new PageFailure("The page's own address answered nothing");
    return route.abort("blockedbyclient");
  }
  return route.fulfill({
    status: served.status,
    headers: served.headers,
    body: Buffer.from(served.body),
  });
}

interface PageOptions {
  withinMs?: number;
  /** The pixels it may be captured at, when its height is not known yet: its own size otherwise. */
  pixels?: number;
}

/** One page of a drawing, opened on the request's address once there is memory for it. */
async function onPage<T>(
  one: Drawing,
  request: DrawRequest,
  work: (page: Page) => Promise<T>,
  { withinMs = PAGE_LIFE.withinMs, pixels }: PageOptions = {},
): Promise<T> {
  const height = Math.max(request.height, request.whole ?? 0);
  const scale = boundedScale(request.width, height, request.scale);
  const megabytes = megabytesOf(pixels ?? request.width * height * scale * scale);
  const { quick, spent } = one;
  if (quick && megabytes > QUICK_PAGE_MB) throw new NotQuick("The page takes too much memory");
  const count = counting(spent);
  const leave = await enterMemory(megabytes);
  let step: keyof Spent = "waitMs";
  const failure: Failure = { error: undefined };
  const life = async (browser: Browser) => {
    const context = await browser.newContext({
      viewport: { width: Math.round(request.width), height: Math.round(request.height) },
      deviceScaleFactor: scale,
      javaScriptEnabled: true,
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    const page = await loaded(context, request, failure);
    count(step);
    step = "captureMs";
    return { context, done: await work(page) };
  };
  try {
    const browser = await one.browser();
    count(step);
    step = "loadMs";
    const left = one.withinMs - spent.loadMs - spent.captureMs;
    const { context, done } = await within(life(browser), Math.min(withinMs, left)).catch(
      (error: unknown) => {
        if (quick && isTimeout(error)) throw new NotQuick("The page takes too long");
        throw told(error, failure);
      },
    );
    count(step);
    // The next page of its drawing runs alone; one that does not close leaves with its browser.
    await closing(Promise.resolve(context));
    return done;
  } catch (error) {
    count(step);
    // No page follows one that failed: its memory is given back once its browser is gone.
    await one.close();
    throw error;
  } finally {
    leave();
  }
}

/** One page alone in its browser, closed once `work` answers or its time is over. */
export function withPage<T>(
  request: DrawRequest,
  work: (page: Page) => Promise<T>,
  { withinMs, ...options }: DrawingOptions & Pick<PageOptions, "withinMs"> = {},
): Promise<T> {
  return drawing((one) => onPage(one, request, work, { withinMs }), options);
}

/**
 * Whether a page ran out of time, or a step of it that waits on the page: it answers nothing, and
 * would answer nothing again. A deadline of ours (the store's) is none of it.
 */
export const isTimeout = (error: unknown): boolean => error instanceof errors.TimeoutError;

/** What `life` answers, refused once `ms` pass: what it does after is no one's. */
async function within<T>(life: Promise<T>, ms: number): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => late.reject(new errors.TimeoutError(`The page was not drawn in ${ms} ms`)),
    ms,
  );
  try {
    return await Promise.race([life, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/** The request's page, opened, its fonts, its images and what its scripts asked for loaded. */
async function loaded(
  context: BrowserContext,
  request: DrawRequest,
  failure: Failure,
): Promise<Page> {
  /** The answers the page waits for, since when it waits for any, and how long it had before. */
  let waiting = 0;
  let since = 0;
  let waited = 0;
  let answered = 0;
  await context.route("**/*", async (route) => {
    if (waiting++ === 0) since = performance.now();
    await answer(route, request.serve, failure, request.url).finally(() => {
      answered = performance.now();
      if (--waiting === 0) waited += answered - since;
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(PAGE_LIFE.loadMs);
  // A page its resolver could not answer fails with the resolver's own error, never Chromium's.
  await page.goto(request.url, { waitUntil: "load" }).catch((error) => {
    const late = waited + (waiting > 0 ? performance.now() - since : 0) > PAGE_LIFE.servedMs;
    throw failure.error ?? (late ? new PageFailure("What the page loads came too late") : error);
  });
  const opened = performance.now();
  await page
    .waitForFunction(() => document.fonts.status === "loaded", undefined, {
      timeout: SETTLE_TIMEOUT_MS,
    })
    .catch(() => undefined);
  // An image the first frame shows, lazily loaded or not, is drawn, not its empty box.
  await page
    .waitForFunction(() => [...document.images].every((image) => image.complete), undefined, {
      timeout: SETTLE_TIMEOUT_MS,
    })
    .catch(() => undefined);
  // What a script loads shows once it came, a 3D model above all; a page that asks for nothing past
  // its load waits for nothing.
  const until = performance.now() + SETTLE_TIMEOUT_MS;
  const waits = () => waiting > 0 || (answered > opened && performance.now() - answered < QUIET_MS);
  while (waits() && performance.now() < until) await page.waitForTimeout(25);
  return page;
}

/**
 * Waits until the page has given a frame. A page captured before its first is refused at once
 * ("Unable to capture screenshot"): beside one that takes the whole processor, its load is over well
 * before it is painted. The second callback runs once the frame of the first is made.
 */
async function framed(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))),
      ),
  );
}

type Kind = "png" | "webp";

/** The page as it stands, its finite animations ended: a PNG, or a WebP of the same pixels. */
async function captured(
  page: Page,
  kind: Kind,
  /** What is taken past the viewport; the viewport alone otherwise. */
  past: { fullPage?: boolean; clip?: { x: 0; y: 0; width: number; height: number } } = {},
): Promise<Uint8Array> {
  const image = new Uint8Array(
    await page.screenshot({
      type: kind,
      animations: "disabled",
      // Its page's life bounds it, never the time a load may take: on a busy server, one capture of
      // a page full of blurs takes longer than that, and all of its drawing was given up for it.
      timeout: 0,
      ...(kind === "webp" ? { quality: 100 } : {}),
      ...past,
    }),
  );
  if (kind === "webp" && !webpShape(image)?.lossless)
    throw new PageFailure("The browser's WebP is not lossless");
  return image;
}

/** The page opened at its size, drawn whole. */
async function sized(page: Page, request: DrawRequest, kind: Kind): Promise<Uint8Array> {
  const { width, height, whole } = request;
  if (whole === undefined) {
    await framed(page);
    return captured(page, kind, { fullPage: request.fullPage ?? false });
  }
  await settledAt(page, width, whole);
  await settledAt(page, width, height);
  return captured(page, kind, { fullPage: true, clip: { x: 0, y: 0, width, height: whole } });
}

/** A PNG of the page at its size and scale. */
export function drawPng(request: DrawRequest): Promise<Uint8Array> {
  return withPage(request, (page) => sized(page, request, "png"));
}

/**
 * A WebP of the page's frame, at a quality: a picture of ours laid out from pictures (a page's far
 * view), a tenth of its PNG's weight.
 */
export function drawWebp(request: DrawRequest, quality: number): Promise<Uint8Array> {
  return withPage(request, async (page) => {
    const session = await page.context().newCDPSession(page);
    await framed(page);
    const { data } = await session.send("Page.captureScreenshot", {
      format: "webp",
      quality,
      clip: { x: 0, y: 0, width: request.width, height: request.height, scale: 1 },
    });
    return new Uint8Array(Buffer.from(data, "base64"));
  });
}

/** A PNG's size, read from its header; null for anything else. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || PNG.some((byte, at) => bytes[at] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * A WebP's size and whether it is lossless (a `VP8L` chunk, alone or in the extended format the
 * browser writes with its colour profile); null for anything else.
 */
export function webpShape(
  bytes: Uint8Array,
): { width: number; height: number; lossless: boolean } | null {
  const ascii = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 30 || ascii(0) !== "RIFF" || ascii(8) !== "WEBP") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size: { width: number; height: number } | null = null;
  let lossless = false;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const [kind, length] = [ascii(at), view.getUint32(at + 4, true)];
    const body = at + 8;
    if (kind === "VP8X" && body + 10 <= bytes.length) {
      // The canvas, each side less one, on 24 bits.
      const side = (from: number) =>
        1 + (view.getUint16(from, true) | (view.getUint8(from + 2) << 16));
      size = { width: side(body + 4), height: side(body + 7) };
    } else if (kind === "VP8L" && body + 5 <= bytes.length) {
      lossless = true;
      const bits = view.getUint32(body + 1, true);
      size ??= { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    } else if (kind === "VP8 " && body + 10 <= bytes.length) {
      size ??= {
        width: view.getUint16(body + 6, true) & 0x3fff,
        height: view.getUint16(body + 8, true) & 0x3fff,
      };
    }
    at = body + length + (length % 2);
  }
  return size ? { ...size, lossless } : null;
}

/** Where our own page of one picture stands: nothing answers there but what `losslessWebp` serves. */
const ENCODE_ORIGIN = "https://encode.invalid";

/**
 * The same pictures as lossless WebPs, pixel for pixel, for those a release before stored as PNGs:
 * each shown at its own size in a page of ours and captured by the browser at quality 100, which it
 * writes lossless. Refused, never guessed: a picture that is no PNG, and a capture that is not
 * lossless or not the picture's size.
 */
export async function losslessWebp(pngs: readonly Uint8Array[]): Promise<Uint8Array[]> {
  const pictures = pngs.map((png) => {
    const size = pngSize(png);
    if (!size) throw new Error("Not a PNG: it is not encoded again");
    return { png, size };
  });
  const largest = Math.max(0, ...pictures.map(({ size }) => size.width * size.height));
  const leave = await enterMemory(megabytesOf(largest));
  try {
    return await drawing(async ({ browser }) => encodedIn(await browser(), pictures));
  } finally {
    leave();
  }
}

async function encodedIn(
  browser: Browser,
  pictures: readonly { png: Uint8Array; size: { width: number; height: number } }[],
): Promise<Uint8Array[]> {
  const context = await browser.newContext({
    deviceScaleFactor: 1,
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  await context.route("**/*", (route) => {
    const asked = new URL(route.request().url());
    const png = pictures[Number(asked.searchParams.get("n"))]?.png;
    if (!png || asked.origin !== ENCODE_ORIGIN) return route.abort("blockedbyclient");
    // Each picture at an address of its own, so the browser's cache never shows the one before.
    return asked.pathname === "/picture.png"
      ? route.fulfill({ contentType: "image/png", body: Buffer.from(png) })
      : route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}img{display:block}</style></head><body><img src="/picture.png?n=${asked.searchParams.get("n")}" alt=""></body></html>`,
        });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(PAGE_LIFE.loadMs);
  const session = await context.newCDPSession(page);
  const made: Uint8Array[] = [];
  for (const [n, { size }] of pictures.entries()) {
    await page.setViewportSize(size);
    await page.goto(`${ENCODE_ORIGIN}/?n=${n}`, { waitUntil: "load" });
    await page.evaluate("document.images[0].decode()");
    await framed(page);
    const { data } = await session.send("Page.captureScreenshot", {
      format: "webp",
      quality: 100,
      clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 },
    });
    const webp = new Uint8Array(Buffer.from(data, "base64"));
    const shape = webpShape(webp);
    if (!shape?.lossless || shape.width !== size.width || shape.height !== size.height)
      throw new Error("The browser's WebP is not the picture, pixel for pixel: the PNG is kept");
    made.push(webp);
  }
  return made;
}

/** What a drawing measured: the page's height, and what keeps it from being drawn whole. */
export interface Measured {
  /** The page's height, in CSS pixels, within the floor and the ceiling asked. */
  height: number;
  /** Its content passed the ceiling: drawn cut there. */
  past: boolean;
  /**
   * Sized by the viewport (`vh`) and holding a fixed element: drawn at its device's height in one
   * capture, its fixed element stands on its first screen, not at its foot.
   */
  viewportBound: boolean;
  /** A block of it scrolls inside, not the document: drawn at its frame, what it hides cut. */
  scrollsInside: boolean;
  /** Sized by its viewport: drawn in one capture at its device's height, never as one tall viewport. */
  viewportSized: boolean;
  /** What does not hold in it as it is laid out. */
  faults: Fault[];
}

interface MeasuredImage extends Measured {
  image: Uint8Array;
}

export interface MeasureRequest {
  url: string;
  serve: DrawRequest["serve"];
  width: number;
  /** The device frame's height: the viewport it is measured in, and its least height. */
  floor: number;
  /** The most it is drawn: past it, cut. */
  max: number;
  /** The scale it is drawn at, for its measured height. */
  scaleFor: (height: number) => number;
  /** The scales it is drawn at again once measured, each in a page opened at it. */
  thenAt?: (measured: Measured) => readonly number[];
  /** One scale more, after them, which the drawing does without when its page does not answer in time. */
  atLast?: (measured: Measured) => number | null;
}

/** The page's own height, as the browser lays it out. */
const SCROLL_HEIGHT = "document.documentElement.scrollHeight";
/** Whether a block scrolls inside the page, holding more than it shows. */
const SCROLLS_INSIDE = `(() => {
  for (const el of document.querySelectorAll("body, body *")) {
    const y = getComputedStyle(el).overflowY;
    if ((y === "auto" || y === "scroll") && el.clientHeight >= 100 && el.scrollHeight > el.clientHeight + 1) return true;
  }
  return false;
})()`;

/** Whether an element stands fixed in the viewport, which a capture past it leaves on its first screen. */
const HAS_FIXED = `[...document.querySelectorAll("body *")].some((el) => {
  const style = getComputedStyle(el);
  return style.position === "fixed" && el.getBoundingClientRect().height > 0 && style.display !== "none";
})`;

/** The page at its full height: its images loaded, even lazily, then a frame laid out. */
async function settledAt(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width: Math.round(width), height: Math.round(height) });
  await page
    .waitForFunction(() => [...document.images].every((image) => image.complete), undefined, {
      timeout: SETTLE_TIMEOUT_MS,
    })
    .catch(() => undefined);
  await framed(page);
}

/** The page drawn as one viewport its full height, what it read of itself with it. */
async function drawnWhole(
  page: Page,
  width: number,
  height: number,
  measured: number,
  max: number,
  floor: number,
): Promise<MeasuredImage> {
  await settledAt(page, width, height);
  const again = Number(await page.evaluate(SCROLL_HEIGHT));
  const scrollsInside = Boolean(await page.evaluate(SCROLLS_INSIDE));
  const faults = await faultsOf(page);
  const past = measured > max;
  if (past || again <= height + 1)
    return {
      image: await captured(page, "webp"),
      height,
      past,
      viewportBound: false,
      scrollsInside,
      viewportSized: false,
      faults,
    };
  // Sized by the viewport (`vh`): drawn in one capture past a viewport of the device's height,
  // which Chromium takes without resizing it, so a block of `100vh` stays the device's height. Its
  // images were loaded at the full height first.
  await settledAt(page, width, floor);
  return {
    image: await captured(page, "webp", { fullPage: true, clip: { x: 0, y: 0, width, height } }),
    height,
    past,
    viewportBound: Boolean(await page.evaluate(HAS_FIXED)),
    scrollsInside,
    viewportSized: true,
    faults,
  };
}

/**
 * A screen's page measured at its device frame, then drawn whole as one viewport of its content's
 * height: `document.documentElement.scrollHeight`, never under the
 * frame, cut past `max`. Measured once, at the frame alone, so no drawing feeds the next. When the
 * measured height lowers the scale, or takes more memory than the page was let in for, it is drawn
 * in a page of its own size.
 */
async function measured(one: Drawing, request: MeasureRequest): Promise<MeasuredImage> {
  const { url, serve, width, max, scaleFor } = request;
  const floor = Math.max(1, request.floor);
  const first = boundedScale(width, floor, scaleFor(floor));
  const last = boundedScale(width, max, scaleFor(max));
  // Its height is not known yet: it enters as the frame, or as the tallest page there is.
  const pixels = width * Math.max(floor * first * first, max * last * last);
  const done = await onPage(
    one,
    { url, serve, width, height: floor, scale: first },
    async (page) => {
      const own = Math.ceil(Number(await page.evaluate(SCROLL_HEIGHT)));
      const height = Math.min(Math.max(own, floor), max);
      const lower = boundedScale(width, height, scaleFor(height)) < first - 1e-9;
      if (lower || width * height * first * first > pixels) return { own, height };
      return drawnWhole(page, width, height, own, max, floor);
    },
    { pixels },
  );
  if ("image" in done) return done;
  return onPage(
    one,
    { url, serve, width, height: done.height, scale: scaleFor(done.height) },
    (page) => drawnWhole(page, width, done.height, done.own, max, floor),
  );
}

/**
 * A screen measured and drawn, then drawn again at each scale `thenAt` answers: lossless WebPs, in
 * that order. Each is a page opened at its own scale, never one page scaled after the fact, which
 * would keep the canvas of a 3D model at the scale it was made for. `last` is the one of `atLast`:
 * `late` when the page did not answer in time for it, the images before it kept.
 */
export function drawMeasured(
  request: MeasureRequest,
  options?: DrawingOptions,
): Promise<Measured & { images: Uint8Array[]; last: Uint8Array | "late" | null }> {
  const { url, serve, width, floor } = request;
  return drawing(
    async (one) => {
      const { image, ...shape } = await measured(one, request);
      const { height, viewportSized } = shape;
      // Sized by its viewport: past a viewport of its device's height, as when it was measured.
      const size = viewportSized ? { height: floor, whole: height } : { height };
      const drawnAt = (scale: number) => {
        const again: DrawRequest = { url, serve, width, ...size, scale };
        return onPage(one, again, (page) => sized(page, again, "webp"));
      };
      const images = [image];
      for (const scale of request.thenAt?.(shape) ?? []) images.push(await drawnAt(scale));
      const scale = request.atLast?.(shape) ?? null;
      const last =
        scale === null
          ? null
          : await drawnAt(scale).catch((error: unknown) => {
              if (isTimeout(error)) return "late" as const;
              throw error;
            });
      return { ...shape, images, last };
    },
    options,
    PAGE_LIFE.drawingMs,
  );
}

/** A PDF of the page, its pages as its own CSS (`@page`) sizes them. */
export function drawPdf(request: DrawRequest): Promise<Uint8Array> {
  return withPage(
    request,
    async (page) =>
      new Uint8Array(await page.pdf({ printBackground: true, preferCSSPageSize: true })),
    { withinMs: PDF_WITHIN_MS },
  );
}

/** What a page reads of itself. */
export function evaluate<T>(request: DrawRequest, script: string): Promise<T> {
  return withPage(request, (page) => page.evaluate(script) as Promise<T>);
}
