import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import type { CDPSession, Page } from "playwright-core";
import { type DrawRequest, PAGE_LIFE, PageFailure, type Served, withPage } from "./index";
import { type EncodedFrame, webm } from "./webm";

/**
 * A page's clip: what goes on moving in its first viewport, recorded as the page plays it, then
 * encoded by the browser itself in a page of ours. The image holds no other encoder.
 */

const { clip: CLIP } = SCREEN_LIMITS;

/** What a page plays once as it opens: only what it shows after is looked at. */
const ENTRANCE_MS = 1_500;
/** Nothing changed for this long: the page is still. A carousel rests less between two slides. */
const REST_MS = 5_000;

/** Where our page that encodes stands: nothing answers there but what `encoded` serves. */
const ENCODE_ORIGIN = "https://encode.invalid";

interface Picture {
  jpeg: Buffer;
  /** When it was shown, in milliseconds on the browser's clock. */
  at: number;
}

/**
 * What the page shows from its first change on, `CLIP.maxSeconds` of it at most and `CLIP.frames` a
 * second, each picture once; `null` where it rests.
 */
async function changes(
  page: Page,
  session: CDPSession,
  size: { width: number; height: number },
): Promise<Picture[] | null> {
  const pictures: Picture[] = [];
  const changed = Promise.withResolvers<true>();
  let last = "";
  session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    session.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
    const at = (metadata.timestamp ?? 0) * 1000;
    const before = pictures.at(-1);
    // A frame is late or early by a few milliseconds, never by a third of the step.
    if (data === last || (before && at - before.at < 700 / CLIP.frames)) return;
    last = data;
    pictures.push({ jpeg: Buffer.from(data, "base64"), at });
    if (pictures.length === 2) changed.resolve(true);
  });
  // Asked at the clip's own size: a screencast answers at the page's, whatever its scale.
  await session.send("Page.startScreencast", {
    format: "jpeg",
    quality: 90,
    maxWidth: size.width,
    maxHeight: size.height,
  });
  const rested = page.waitForTimeout(REST_MS).then(() => false);
  if (!(await Promise.race([changed.promise, rested]))) return null;
  await page.waitForTimeout(CLIP.maxSeconds * 1000);
  await session.send("Page.stopScreencast");
  return pictures.slice(1);
}

/**
 * Whether the page is given its frames, watched from its opening on: a browser that captures long
 * pages beside it gives none for seconds, and what moves then looks still.
 */
const WATCH_FRAMES = `(() => {
  globalThis.longest = 0;
  globalThis.last = performance.now();
  requestAnimationFrame(function next() {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
    requestAnimationFrame(next);
  });
  return 0;
})()`;
/** The longest the page went without one, in milliseconds. */
const LONGEST_WAIT = "Math.max(longest, performance.now() - last)";
/** Past it, what was seen of the page says nothing of it. */
const WAIT_MS = 1_000;

/**
 * Whether anything in the page may go on moving: a script but ours (`LINK_SCRIPT`), an animation longer
 * than an entrance, a video, a picture of a kind that plays. Most screens hold none, and are not
 * waited for.
 */
const MAY_MOVE = `document.querySelector("script:not([data-boardy]),video,marquee,iframe,object,embed,animate,animateMotion,animateTransform,set") !== null
  || document.getAnimations().some((one) => one.effect?.getComputedTiming().endTime > ${ENTRANCE_MS})
  || [...document.images].some(({ currentSrc }) => currentSrc !== "" && !/\\.(png|jpe?g|avif)([?#]|$)/i.test(currentSrc))`;

/** The longest turn of the page's animations that never end, in milliseconds. */
const LONGEST_TURN = `Math.max(0, ...document.getAnimations().map((one) => {
  const { iterations, duration, direction } = one.effect?.getComputedTiming() ?? {};
  return iterations === Infinity ? Number(duration) * (direction.startsWith("alternate") ? 2 : 1) : 0;
}))`;

/** Reads a number of a page, apart from its scripts. */
type Apart = (expression: string) => Promise<number>;

/**
 * In a world of our own beside the page's: it sees the same document, and nothing the page's scripts
 * overrode, so none of them chooses what is answered, nor its weight.
 */
async function apartFrom(session: CDPSession): Promise<Apart> {
  const { frameTree } = await session.send("Page.getFrameTree");
  const { executionContextId: contextId } = await session.send("Page.createIsolatedWorld", {
    frameId: frameTree.frame.id,
  });
  return async (expression) => {
    const { result } = await session.send("Runtime.evaluate", {
      expression,
      contextId,
      awaitPromise: true,
      returnByValue: true,
    });
    return Number(result.value);
  };
}

/**
 * How long the loop lasts, in milliseconds: whole turns of the page's longest animation where they
 * fit, else until a second that moves, so a carousel's shows its slide change. `null` for what moved
 * once and stopped: an entrance, however slow.
 */
function lengthOf(pictures: readonly Picture[], turn: number): number | null {
  const [least, most] = [CLIP.minSeconds * 1000, CLIP.maxSeconds * 1000];
  const start = pictures[0]?.at ?? 0;
  const moves = (from: number, to: number) =>
    pictures.some(({ at }) => at >= start + from && at < start + to);
  if (!moves(least, most + 1)) return null;
  const whole = turn > 0 ? turn * Math.ceil(least / turn) : 0;
  if (whole > 0 && whole <= most) return whole;
  for (let ms = least; ms < most; ms += 1000) if (moves(ms - 1000, ms)) return ms;
  return most;
}

/** Runs in our page: the pictures it is served, encoded one after the other. */
const ENCODE = `async ({ instants, size, codec, width, height, bitrate, framerate }) => {
  const frames = [];
  let failed = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      frames.push({ at: chunk.timestamp / 1000, key: chunk.type === "key", data: btoa(binary) });
    },
    error: (error) => { failed = error; },
  });
  encoder.configure({ codec, width, height, bitrate, framerate });
  for (const [n, at] of instants.entries()) {
    const picture = await createImageBitmap(await (await fetch("/" + n + ".jpg")).blob(), {
      resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high",
    });
    const frame = new VideoFrame(picture, { timestamp: at * 1000, visibleRect: { x: 0, y: 0, width, height } });
    encoder.encode(frame, { keyFrame: n === 0 });
    frame.close();
    picture.close();
    while (encoder.encodeQueueSize > 2 && !failed) await new Promise((next) => encoder.addEventListener("dequeue", next, { once: true }));
    if (failed) throw failed;
  }
  await encoder.flush();
  return frames;
}`;

/** The pictures as a silent WebM lasting `ms`, each the whole page at `size`. */
async function encoded(
  pictures: readonly Picture[],
  size: { width: number; height: number },
  ms: number,
): Promise<Uint8Array> {
  // Its colours are kept two pixels by two: an odd row or column is left out.
  const even = (side: number) => Math.max(2, Math.floor(side / 2) * 2);
  const kept = { width: even(size.width), height: even(size.height) };
  const file = (contentType: string, body: Uint8Array): Served => ({
    status: 200,
    headers: { "Content-Type": contentType },
    body,
  });
  const start = pictures[0]?.at ?? 0;
  const asked = {
    instants: pictures.map(({ at }) => Math.round(at - start)),
    codec: "vp09.00.40.08",
    size,
    ...kept,
    bitrate: CLIP.bitrate,
    framerate: CLIP.frames,
  };
  const frames = await withPage(
    {
      url: `${ENCODE_ORIGIN}/`,
      serve: async (url) => {
        const { pathname } = new URL(url);
        const picture = pictures[Number(/^\/(\d+)\.jpg$/.exec(pathname)?.[1])];
        if (picture) return file("image/jpeg", picture.jpeg);
        return pathname === "/"
          ? file("text/html", new TextEncoder().encode("<!doctype html>"))
          : null;
      },
      width: 100,
      height: 100,
      scale: 1,
    },
    (page) =>
      page.evaluate(`(${ENCODE})(${JSON.stringify(asked)})`) as Promise<
        { at: number; key: boolean; data: string }[]
      >,
  );
  return webm(
    frames.map(
      ({ at, key, data }): EncodedFrame => ({ at, key, data: Buffer.from(data, "base64") }),
    ),
    { codec: "V_VP9", ...kept, seconds: ms / 1000 },
  );
}

/**
 * What goes on moving in the page's first viewport, as a silent loop within `SCREEN_LIMITS.clip`;
 * `null` where nothing does, or where it moves too much for its weight. Fails where the browser was
 * too busy to tell.
 */
export async function recordClip(
  request: Pick<DrawRequest, "url" | "serve" | "width" | "height">,
): Promise<Uint8Array | null> {
  const scale = Math.min(1, CLIP.side / Math.max(request.width, request.height));
  const size = {
    width: Math.round(request.width * scale),
    height: Math.round(request.height * scale),
  };
  const recorded = await withPage(
    { ...request, scale: 1 },
    async (page) => {
      const session = await page.context().newCDPSession(page);
      const apart = await apartFrom(session);
      if (!(await apart(MAY_MOVE))) return null;
      await apart(WATCH_FRAMES);
      await page.waitForTimeout(ENTRANCE_MS);
      const pictures = await changes(page, session, size);
      if ((await apart(LONGEST_WAIT)) > WAIT_MS)
        throw new PageFailure(
          "The browser gave the page no frame for a while: it is recorded again",
        );
      return pictures && { pictures, turn: await apart(LONGEST_TURN) };
    },
    { withinMs: PAGE_LIFE.recordMs },
  );
  if (!recorded) return null;
  const { pictures } = recorded;
  const ms = lengthOf(pictures, recorded.turn);
  if (ms === null) return null;
  const end = (pictures[0]?.at ?? 0) + ms;
  const clip = await encoded(
    pictures.filter(({ at }) => at < end),
    size,
    ms,
  );
  return clip.byteLength <= CLIP.bytes ? clip : null;
}
