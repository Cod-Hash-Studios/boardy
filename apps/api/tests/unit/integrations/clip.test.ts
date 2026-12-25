import { afterEach, describe, expect, it } from "bun:test";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import {
  browserInstalled,
  drawMeasured,
  evaluate,
  PAGE_LIFE,
} from "../../../src/integrations/headless-browser";
import { recordClip } from "../../../src/integrations/headless-browser/clip";

const { clip: CLIP } = SCREEN_LIMITS;
const html = (body: string) => ({
  status: 200,
  body: new TextEncoder().encode(
    `<!doctype html><html><body style="margin:0">${body}</body></html>`,
  ),
  headers: { "Content-Type": "text/html" },
});
const page = (body: string, width = 390, height = 844) => ({
  url: "https://screens.invalid/a.html",
  serve: async (url: string) => (url.endsWith("/a.html") ? html(body) : null),
  width,
  height,
});

/** What a browser reads of a clip: whether it plays it, its size, how long it lasts, and two of its instants. */
function played(clip: Uint8Array) {
  const url = "https://player.invalid/";
  return evaluate<{
    width: number;
    height: number;
    seconds: number;
    loops: boolean;
    reds: number[];
  }>(
    {
      url,
      serve: async (asked) =>
        asked === url
          ? html("<video muted playsinline src=/clip.webm></video><canvas></canvas>")
          : // By ranges, as the screens' origin serves it: a browser seeks in nothing else.
            {
              status: 206,
              body: clip,
              headers: {
                "Content-Type": "video/webm",
                "Content-Range": `bytes 0-${clip.byteLength - 1}/${clip.byteLength}`,
              },
            },
      width: 200,
      height: 200,
      scale: 1,
    },
    `(async () => {
      const video = document.querySelector("video");
      const canvas = document.querySelector("canvas");
      if (video.readyState < 2) await new Promise((ready, no) => { video.onloadeddata = ready; video.onerror = () => no(video.error.message); });
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      // Where the red square stands, in shares of the width.
      const red = async (at) => {
        video.currentTime = at;
        await new Promise((done) => { video.onseeked = done; });
        // A busy browser says it is there before it has the picture: what it draws then is empty.
        context.clearRect(0, 0, canvas.width, canvas.height);
        let row = [];
        while (row[3] !== 255) {
          await new Promise(requestAnimationFrame);
          context.drawImage(video, 0, 0);
          row = context.getImageData(0, 5, canvas.width, 1).data;
        }
        for (let x = 0; x < canvas.width; x++) if (row[x * 4] > 150 && row[x * 4 + 1] < 110) return x / canvas.width;
        return -1;
      };
      const reds = [];
      for (const at of [0, 0.25, 0.5, 0.75]) reds.push(await red(at));
      video.loop = true;
      video.currentTime = Math.max(0, video.duration - 0.2);
      await video.play();
      const until = performance.now() + 2000;
      let last = video.currentTime;
      let loops = false;
      while (!loops && performance.now() < until) {
        await new Promise(requestAnimationFrame);
        loops = video.currentTime < last;
        last = video.currentTime;
      }
      return { width: video.videoWidth, height: video.videoHeight, seconds: video.duration, loops, reds };
    })()`,
  );
}

const CROSSES = (seconds: number) =>
  `<style>@keyframes cross{to{transform:translateX(300px)}}i{display:block;width:60px;height:60px;background:red;animation:cross ${seconds}s linear infinite}</style><i></i>`;

describe.skipIf(!browserInstalled())("a page's clip", () => {
  const usual = { ...PAGE_LIFE };
  afterEach(() => Object.assign(PAGE_LIFE, usual));

  it("plays in a browser, at the pace the page has, a whole number of its turns", async () => {
    const clip = await recordClip(page(CROSSES(1)));
    if (!clip) throw new Error("no clip of a page that moves");
    const { width, height, seconds, loops, reds } = await played(clip);
    expect(width).toBeLessThanOrEqual(CLIP.side);
    expect(height).toBeLessThanOrEqual(CLIP.side);
    expect(width / height).toBeCloseTo(390 / 844, 1);
    expect(seconds).toBeCloseTo(CLIP.minSeconds, 1);
    expect(loops).toBe(true);
    // A quarter of a second apart, the square is a quarter of its way further, but where it starts again.
    const steps = reds.slice(1).map((at, index) => at - (reds[index] ?? 0));
    const way = 300 / 390 / 4;
    expect(steps.filter((step) => Math.abs(step - way) < 0.08).length).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it("holds the whole width of a page wider than itself, made smaller", async () => {
    const clip = await recordClip(page(CROSSES(1), 1920, 1200));
    if (!clip) throw new Error("no clip of a page that moves");
    const { width, height, reds } = await played(clip);
    expect([width, height]).toEqual([CLIP.side, 800]);
    // The square crosses 300 of the page's 1920 pixels, never 300 of the clip's 1280.
    expect(Math.max(...reds)).toBeLessThanOrEqual(300 / 1920);
    expect(Math.max(...reds)).toBeGreaterThan(75 / 1920);
  }, 60_000);

  it("reads nothing a page says of itself: its scripts choose neither the length nor its weight", async () => {
    const lies = `<script>document.getAnimations = () => [{ effect: { getComputedTiming: () => ({ iterations: Infinity, duration: 4000, direction: "normal" }) } }]; Math.max = () => 4000;</script>`;
    const clip = await recordClip(page(lies + CROSSES(1)));
    if (!clip) throw new Error("no clip of a page that moves");
    expect((await played(clip)).seconds).toBeCloseTo(CLIP.minSeconds, 1);
  }, 60_000);

  it("is none of an entrance played once, one after the other included", async () => {
    const cards = Array.from(
      { length: 6 },
      (_, n) => `<p style="animation-delay:${n * 0.4}s"></p>`,
    );
    const enters = `<style>@keyframes enter{from{opacity:0;transform:translateY(40px)}}p{height:80px;margin:10px;background:red;animation:enter .6s both}</style>${cards.join("")}`;
    expect((await recordClip(page(enters)))?.byteLength ?? null).toBeNull();
  }, 60_000);

  it("is not waited for where nothing can go on moving, our own script in the page or not", async () => {
    // Less than the entrance, then the rest, that a page which may move is given.
    PAGE_LIFE.recordMs = 6_000;
    const still = `<style>@keyframes enter{from{opacity:0}}h1{animation:enter .4s}</style><h1>Accueil</h1><script data-boardy="links">void 0</script>`;
    expect(await recordClip(page(still))).toBeNull();
  }, 30_000);

  it("shows a carousel change, which rests four seconds between two", async () => {
    const carousel = `<style>div{display:flex;width:300vw;transition:transform .5s}b{width:100vw;height:300px}</style><div id=c><b style="background:red"></b><b style="background:green"></b><b style="background:blue"></b></div><script>let n=0;setInterval(()=>{n=(n+1)%3;c.style.transform="translateX(-"+n*100+"vw)"},4000)</script>`;
    const clip = await recordClip(page(carousel));
    if (!clip) throw new Error("no clip of a carousel");
    const { seconds } = await played(clip);
    // From one change to the next: longer than what moves without rest.
    expect(seconds).toBeGreaterThan(CLIP.minSeconds);
    expect(seconds).toBeLessThanOrEqual(CLIP.maxSeconds);
  }, 60_000);

  it("never finds still what moves while the images of long pages are drawn beside it: it fails, to be tried again", async () => {
    const long = page(
      `<div style="height:16000px;background:linear-gradient(red,blue)">${"<p>texte</p>".repeat(200)}</div>`,
      1440,
    );
    let over = false;
    const drawing = Array.from({ length: 3 }, async () => {
      while (!over)
        await drawMeasured({ ...long, floor: 900, max: 16_000, scaleFor: () => 1280 / 1440 });
    });
    await Bun.sleep(1_500);
    const found = await recordClip(page(CROSSES(1))).then(
      (clip) => (clip ? "a clip" : "still"),
      (error: Error) => (/recorded again/.test(error.message) ? "too busy" : error.message),
    );
    over = true;
    await Promise.all(drawing);
    expect(["a clip", "too busy"]).toContain(found);
  }, 60_000);

  it("is bounded, however much moves", async () => {
    // The heaviest there is to encode: every pixel another, at each frame.
    const noise = `<canvas id=c width=200 height=430 style="width:100vw;height:100vh"></canvas><script>const g=c.getContext("2d");(function f(){const d=g.createImageData(200,430);for(let i=0;i<d.data.length;i+=4){d.data[i]=Math.random()*255;d.data[i+1]=Math.random()*255;d.data[i+3]=255}g.putImageData(d,0,0);requestAnimationFrame(f)})()</script>`;
    const clip = await recordClip(page(noise));
    if (!clip) throw new Error("no clip of a page that moves");
    expect(clip.byteLength).toBeLessThanOrEqual(CLIP.bytes);
    expect((await played(clip)).seconds).toBeLessThanOrEqual(CLIP.maxSeconds);
    const large = await recordClip(page(CROSSES(1), 3000, 9000));
    if (!large) throw new Error("no clip of a large page that moves");
    const shown = await played(large);
    expect([shown.width <= CLIP.side, shown.height]).toEqual([true, CLIP.side]);
  }, 60_000);

  it("is none of a page that answers nothing once loaded, and holds no job", async () => {
    PAGE_LIFE.recordMs = 4_000;
    const stuck = recordClip(
      page(`<script>onload = () => setTimeout(() => { for (;;) {} }, 50)</script>`),
    );
    const outcome = await stuck.then(
      () => "answered",
      (error: Error) => error.name,
    );
    expect(outcome).toBe("TimeoutError");
  }, 30_000);
});
