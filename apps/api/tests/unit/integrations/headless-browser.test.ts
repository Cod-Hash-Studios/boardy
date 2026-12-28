import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { until } from "@app/testing/wait";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { describeError } from "@app/utils/describe-error";
import {
  boundedScale,
  browserInstalled,
  drawMeasured,
  drawPdf,
  drawPng,
  evaluate,
  holdsHeadlessShell,
  isTimeout,
  launchOptions,
  NotQuick,
  nothingSpent,
  PAGE_LIFE,
  webpShape,
  withPage,
} from "../../../src/integrations/headless-browser";
import { megabytesOf, roomOf } from "../../../src/integrations/headless-browser/room";
import { imageScale, sharpScale } from "../../../src/modules/screens/mappers";

describe("the renderer's launch", () => {
  it("runs Chromium in its sandbox, with no secret of the API's in its environment, and no way out", () => {
    const options = launchOptions();
    expect(options.chromiumSandbox).toBe(true);
    expect(options.args ?? []).not.toContain("--no-sandbox");
    expect(options.env).toEqual({});
    for (const name of [
      "DATABASE_URL",
      "BETTER_AUTH_SECRET",
      "STORAGE_SECRET_ACCESS_KEY",
      "SCREENS_SIGNING_SECRET",
    ]) {
      expect(Object.keys(options.env ?? {})).not.toContain(name);
    }
    expect(options.proxy?.server).toBe("http://127.0.0.1:9");
    expect(options.args).toContain("--force-webrtc-ip-handling-policy=disable_non_proxied_udp");
    expect(options.args).toContain("--webrtc-ip-handling-policy=disable_non_proxied_udp");
  });
});

describe("a drawing's size", () => {
  it("keeps the scale asked within 16,000 device pixels a side and 40 million in all", () => {
    expect(boundedScale(390, 844, 2)).toBe(2);
    expect(390 * boundedScale(390, 8000, 4)).toBeLessThanOrEqual(16_000);
    expect(8000 * boundedScale(390, 8000, 4)).toBeLessThanOrEqual(16_000);
    const scale = boundedScale(8000, 8000, 2);
    expect(8000 * scale * 8000 * scale).toBeLessThanOrEqual(40_000_001);
  });
});

describe("a screen's images from afar", () => {
  it("draws the small one 640 wide, its area bounded so a far board of tall screens stays light", () => {
    expect(imageScale("small", 390, 844)).toBe(640 / 390);
    const tall = imageScale("small", 390, 3000);
    expect(390 * tall * 3000 * tall).toBeLessThanOrEqual(SCREEN_LIMITS.smallPixels + 1);
    expect(imageScale("large", 390, 3000)).toBe(1280 / 390);
    expect(8000 * imageScale("large", 390, 8000)).toBeLessThanOrEqual(SCREEN_LIMITS.drawSide);
  });
});

describe("a screen's sharp image", () => {
  it("is twice its width, within 20 million pixels, and none where the large one is nearly as wide", () => {
    expect(sharpScale(1440, 900)).toBe(2);
    expect(sharpScale(390, 844)).toBeNull();
    expect(sharpScale(700, 900)).toBeNull();
    const long = sharpScale(1440, 7200) ?? 0;
    expect(1440 * long).toBeCloseTo(2000);
    // So long that its sharp one would show no more than its large one.
    expect(sharpScale(1440, 16_000)).toBeNull();
  });
});

describe("the still of a page sized by its viewport", () => {
  it("is drawn sharp at 100 % on a 2x screen, twice its width at least, within the drawing's bounds", () => {
    // A desktop landing: 1280 wide would be under 2x; drawn at 2x, 2,880 wide.
    expect(imageScale("large", 1440, 1808, true)).toBe(2);
    expect(imageScale("large", 390, 1808, true)).toBe(1280 / 390);
    const tall = imageScale("large", 1440, 8000, true);
    expect(1440 * tall * 8000 * tall).toBeLessThanOrEqual(SCREEN_LIMITS.drawPixels + 1);
    expect(8000 * tall).toBeLessThanOrEqual(SCREEN_LIMITS.drawSide);
  });
});

describe("a browser found where it is installed", () => {
  it("knows Playwright's headless shell, which the image holds alone, among a directory's entries", () => {
    // What `/ms-playwright` holds in the image: the boot check called it no browser at all.
    expect(holdsHeadlessShell(["chromium_headless_shell-1255", "ffmpeg-1013"])).toBe(true);
    expect(holdsHeadlessShell(["ffmpeg-1013", ".links"])).toBe(false);
    expect(holdsHeadlessShell([])).toBe(false);
  });
});

describe.skipIf(!browserInstalled())("a page whose script loads what it shows", () => {
  /** A scene as three.js loads one: a model once the page runs, then the texture the model names. */
  const scene = {
    url: "https://screens.invalid/scene.html",
    serve: async (url: string) => {
      const of = (text: string, type: string) => ({
        status: 200,
        body: new TextEncoder().encode(text),
        headers: { "Content-Type": type },
      });
      if (url.endsWith("scene.html"))
        return of(
          `<!doctype html><body><script type="module">
            const texture = await (await fetch("model.glb")).text();
            document.body.append(await (await fetch(texture)).text());
          </script></body>`,
          "text/html",
        );
      await Bun.sleep(300);
      return of(url.endsWith("model.glb") ? "texture.png" : "Le modèle", "text/plain");
    },
    width: 200,
    height: 200,
    scale: 1,
  };

  it("is drawn with it, however late it comes", async () => {
    expect(await evaluate(scene, "document.body.innerText")).toBe("Le modèle");
  });

  it("is drawn without what never comes", async () => {
    const serve = (url: string) =>
      url.endsWith("model.glb") ? Promise.withResolvers<never>().promise : scene.serve(url);
    expect(await evaluate({ ...scene, serve }, "document.body.innerText")).toBe("");
  }, 15_000);
});

describe.skipIf(!browserInstalled())("a page that never answers", () => {
  const usual = { ...PAGE_LIFE };
  afterEach(() => Object.assign(PAGE_LIFE, usual));

  const page = (body: string) => ({
    url: "https://screens.invalid/a.html",
    serve: async () => ({
      status: 200,
      body: new TextEncoder().encode(`<!doctype html><html><body>${body}</body></html>`),
      headers: { "Content-Type": "text/html" },
    }),
    width: 200,
    height: 200,
    scale: 1,
  });
  // Loops once its height is read, so after its load: past each of Playwright's own deadlines.
  const loops = page(
    "<script>Object.defineProperty(Element.prototype,'scrollHeight',{get(){for(;;);}})</script>",
  );
  const never = "new Promise(() => {})";
  const failure = (drawn: Promise<unknown>) =>
    drawn.then(
      () => "drawn",
      (error: Error) => error.name,
    );

  it("is given up on whole, and the next page is drawn", async () => {
    PAGE_LIFE.withinMs = 1_500;
    const { url, serve, width } = loops;
    const measured = drawMeasured({ url, serve, width, floor: 200, max: 900, scaleFor: () => 1 });
    expect(await failure(measured)).toBe("TimeoutError");
    expect(await failure(evaluate(loops, never))).toBe("TimeoutError");
    PAGE_LIFE.withinMs = usual.withinMs;
    expect((await drawPng(page("<p>Suivant</p>"))).byteLength).toBeGreaterThan(0);
    expect((await drawPdf(page("<p>Suivant</p>"))).byteLength).toBeGreaterThan(0);
  });

  it("takes its own browser with it when it does not close, and no page drawn beside it", async () => {
    PAGE_LIFE.closeMs = 0;
    const beside = Promise.withResolvers<void>();
    const opened = Promise.withResolvers<void>();
    const { serve, ...at } = page('<p>Voisin</p><script src="late.js"></script>');
    const neighbour = evaluate(
      {
        ...at,
        // Still loading when the browser of the page that hangs is closed under it.
        serve: async (url) => {
          if (!url.endsWith("late.js")) return serve();
          opened.resolve();
          await beside.promise;
          return null;
        },
      },
      "document.body.innerText",
    );
    await opened.promise;
    PAGE_LIFE.withinMs = 1_000;
    expect(await failure(evaluate(loops, never))).toBe("TimeoutError");
    beside.resolve();
    expect(await neighbour).toBe("Voisin");
  });

  it("leaves the quick drawings for the slow ones, which alone give up on it", async () => {
    Object.assign(PAGE_LIFE, { withinMs: 1_500, quickMs: 1_500 });
    const { url, serve, width } = loops;
    const asked = { url, serve, width, floor: 200, max: 900, scaleFor: () => 1 };
    const quick = await drawMeasured(asked, { quick: true }).catch((error: unknown) => error);
    expect(quick).toBeInstanceOf(NotQuick);
    expect(isTimeout(quick)).toBe(false);
    const slow = await drawMeasured(asked).catch((error: unknown) => error);
    expect(isTimeout(slow)).toBe(true);
  });

  it("keeps the images it has when the last one alone does not come", async () => {
    PAGE_LIFE.withinMs = 2_500;
    const { url, serve, width } = page(
      "<p>Lourd</p><script>if (devicePixelRatio > 2) onload = () => setTimeout(() => { for (;;); }, 50)</script>",
    );
    const asked = { url, serve, width, floor: 200, max: 900, scaleFor: () => 1 };
    const drawn = await drawMeasured({ ...asked, thenAt: () => [2], atLast: () => 3 });
    expect(drawn.images).toHaveLength(2);
    expect(drawn.last).toBe("late");
    const light = await drawMeasured({ ...asked, thenAt: () => [2], atLast: () => 1.5 });
    expect(light.last).toBeInstanceOf(Uint8Array);
  });

  it("gives a capture its page's life, not the time a load may take", async () => {
    PAGE_LIFE.loadMs = 300;
    // Each of its frames takes longer than that, from its load on.
    const heavy = page(
      "<p>Lourd</p><script>const frame = () => { for (const end = performance.now() + 350; performance.now() < end; ); requestAnimationFrame(frame); }; onload = () => setTimeout(frame)</script>",
    );
    expect((await drawPng(heavy)).byteLength).toBeGreaterThan(0);
  }, 30_000);

  it("nor holds the slow ones a page after another, each within its own time", async () => {
    PAGE_LIFE.drawingMs = 2_000;
    const { url, serve, width } = page(
      "<script>for (const end = performance.now() + 900; performance.now() < end; );</script>",
    );
    const asked = { url, serve, width, floor: 200, max: 900, scaleFor: () => 1 };
    const slow = drawMeasured({ ...asked, thenAt: () => [2, 3] });
    expect(await failure(slow)).toBe("TimeoutError");
  });

  it("is none whose files the store answers one late after another, none of them alone too late", async () => {
    Object.assign(PAGE_LIFE, { loadMs: 1_500, servedMs: 750 });
    const slowly = {
      ...page('<link rel="stylesheet" href="0.css">'),
      // Each names the next, and none is asked before the one that names it.
      serve: async (url: string) => {
        const at = /(\d+)\.css$/.exec(url)?.[1];
        if (!at) return page('<link rel="stylesheet" href="0.css">').serve();
        await Bun.sleep(400);
        const body = new TextEncoder().encode(`@import "${Number(at) + 1}.css";`);
        return { status: 200, body, headers: { "Content-Type": "text/css" } };
      },
    };
    const failed = await evaluate(slowly, "1").catch((error: unknown) => error);
    expect(String(failed)).toContain("too late");
    expect(isTimeout(failed)).toBe(false);
  });

  it("is none whose file the store answers too late: that one is tried again", async () => {
    const owed = {
      ...page(""),
      serve: async () => Promise.reject(new DOMException("too late", "TimeoutError")),
    };
    const failed = await evaluate(owed, "1").catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(DOMException);
    expect(isTimeout(failed)).toBe(false);
  });
});

describe.skipIf(!browserInstalled())("what a page that failed says", () => {
  // As a board's address, which opens it to whoever holds it.
  const secret = "PAYLOAD.SIGNATURE";
  const request = {
    url: `https://screens.invalid/b/${secret}/home.html`,
    serve: async () => ({
      status: 200,
      body: new TextEncoder().encode(
        `<!doctype html><script>
          Object.defineProperty(Element.prototype, "scrollHeight", { get() { throw new Error("Bonjour Alice"); } });
        </script>`,
      ),
      headers: { "Content-Type": "text/html" },
    }),
    width: 200,
    height: 200,
    scale: 1,
  };
  const said = async (drawn: Promise<unknown>) =>
    describeError(
      await drawn.then(
        () => "drawn",
        (error: unknown) => error,
      ),
    );

  it("is neither its address nor a word of its own, whatever failed", async () => {
    const { url, serve, width } = request;
    const measured = { url, serve, width, floor: 200, max: 900, scaleFor: () => 1 };
    const failures = [
      await said(drawMeasured(measured)),
      await said(
        withPage(request, async (page) => {
          await page.context().browser()?.close();
          await page.goto(url);
        }),
      ),
      await said(withPage(request, (page) => page.goto(url, { timeout: 1 }))),
    ].map((one) => JSON.stringify(one));
    for (const one of failures) {
      expect(one).not.toContain(secret);
      expect(one).not.toContain("Alice");
    }
    // What tells one failure from another is kept.
    expect(failures[0]).toContain("words of its own");
    expect(failures[1]).toContain("has been closed");
    expect(failures[2]).toContain("TimeoutError");
  });
});

describe.skipIf(!browserInstalled())("a screen measured, then drawn at each scale", () => {
  const measured = (body: string, width = 200) => ({
    url: "https://screens.invalid/a.html",
    serve: async () => ({
      status: 200,
      body: new TextEncoder().encode(`<!doctype html><html><body>${body}</body></html>`),
      headers: { "Content-Type": "text/html" },
    }),
    width,
    floor: 200,
    max: 16_000,
    scaleFor: () => 1,
  });

  it("answers lossless WebPs in the order asked, each at its scale, and what they took", async () => {
    const spent = nothingSpent();
    const { height, images } = await drawMeasured(
      { ...measured('<div style="height:392px"></div>'), thenAt: () => [2, 0.5] },
      { spent },
    );
    expect(height).toBe(408);
    expect(images.map((image) => webpShape(image))).toEqual([
      { width: 200, height: 408, lossless: true },
      { width: 400, height: 816, lossless: true },
      { width: 100, height: 204, lossless: true },
    ]);
    expect(spent.loadMs).toBeGreaterThan(0);
    expect(spent.captureMs).toBeGreaterThan(0);
  });

  it("opens each at its own scale, so a canvas made at the device's is as sharp as its page", async () => {
    const canvas = `<canvas id="c"></canvas><script>c.width = 100 * devicePixelRatio; document.title = c.width; fetch("made-" + c.width)</script>`;
    const made: string[] = [];
    const request = measured(canvas);
    await drawMeasured({
      ...request,
      serve: async (url) => {
        const at = /made-(\d+)$/.exec(url)?.[1];
        if (at) made.push(at);
        return request.serve();
      },
      thenAt: () => [2, 3],
    });
    expect(made).toEqual(["100", "200", "300"]);
  });

  it("taller than the memory its page took lets it be drawn, it is opened again with its own", async () => {
    let opened = 0;
    const request = measured('<div style="height:984px"></div>');
    const drawn = (scaleFor: () => number) =>
      drawMeasured({
        ...request,
        serve: () => {
          opened++;
          return request.serve();
        },
        scaleFor,
      });
    expect((await drawn(() => 1)).height).toBe(1_000);
    expect(opened).toBe(1);
    // Its place was that of a page 200 tall at 8, or of one 16,000 tall at 1: it is five times the first.
    const { images } = await drawn(() => 8);
    expect(opened).toBe(3);
    expect(webpShape(images[0] ?? new Uint8Array())).toMatchObject({ width: 1_600, height: 8_000 });
  });

  it("too large to be quick, it leaves for the slow ones before it is drawn so", async () => {
    // 30 million pixels, some 700 megabytes: more than half of what all the drawings share.
    const tall = {
      ...measured('<div style="height:7500px"></div>', 1000),
      thenAt: () => [2],
    };
    const quick = await drawMeasured(tall, { quick: true }).catch((error: unknown) => error);
    expect(quick).toBeInstanceOf(NotQuick);
    const { images } = await drawMeasured(tall);
    expect(webpShape(images[1] ?? new Uint8Array())).toEqual({
      width: 2000,
      height: 15_032,
      lossless: true,
    });
  });
});

describe.skipIf(!browserInstalled())("a page whose first frame is late", () => {
  const late = {
    url: "https://screens.invalid/a.html",
    serve: async () => ({
      status: 200,
      body: new TextEncoder().encode(
        `<!doctype html><p>Bonjour</p><script>
          const frame = requestAnimationFrame;
          window.requestAnimationFrame = (run) =>
            frame(() => setTimeout(() => { window.framed = true; run(performance.now()); }, 300));
        </script>`,
      ),
      headers: { "Content-Type": "text/html" },
    }),
    width: 200,
    height: 200,
    scale: 1,
  };

  it("is captured once it gave one: Chromium refuses it before, on a machine as loaded as this page pretends", async () => {
    const pages = await withPage(late, async (page) => Object.getPrototypeOf(page) as typeof page);
    const capture = pages.screenshot;
    const refusing = spyOn(pages, "screenshot").mockImplementation(async function (
      this: typeof pages,
      options,
    ) {
      if (!(await this.evaluate("window.framed === true")))
        throw new Error("Unable to capture screenshot");
      return capture.call(this, options);
    });
    try {
      expect((await drawPng(late)).byteLength).toBeGreaterThan(0);
      const { url, serve, width } = late;
      const asked = { url, serve, width, floor: 200, max: 900, scaleFor: () => 1 };
      expect((await drawMeasured({ ...asked, thenAt: () => [2] })).images).toHaveLength(2);
    } finally {
      refusing.mockRestore();
    }
  });
});

describe.skipIf(process.platform !== "linux" || !browserInstalled())(
  "a drawing's browser on the machine",
  () => {
    /** The browsers this process started, by their command lines. */
    const browsers = () =>
      readdirSync("/proc")
        .filter((entry) => /^\d+$/.test(entry))
        .filter((pid) => {
          try {
            const parent = /^PPid:\s+(\d+)$/m.exec(
              readFileSync(`/proc/${pid}/status`, "utf8"),
            )?.[1];
            return (
              Number(parent) === process.pid &&
              /chrom/i.test(readFileSync(`/proc/${pid}/cmdline`, "utf8"))
            );
          } catch {
            return false;
          }
        });

    it("is gone once the drawing ends, a page that loops included", async () => {
      const usual = { ...PAGE_LIFE };
      const request = {
        url: "https://screens.invalid/a.html",
        serve: async () => ({
          status: 200,
          body: new TextEncoder().encode("<!doctype html><p>Bonjour</p>"),
          headers: { "Content-Type": "text/html" },
        }),
        width: 200,
        height: 200,
        scale: 1,
      };
      expect(await evaluate(request, "document.body.innerText")).toBe("Bonjour");
      try {
        PAGE_LIFE.withinMs = 1_000;
        await evaluate(request, "(() => { for (;;); })()").catch(() => undefined);
      } finally {
        Object.assign(PAGE_LIFE, usual);
      }
      await until("no browser left", () => browsers().length === 0);
    });
  },
);

describe("a room of a size", () => {
  it("lets in what fits, first come first in: a small one never passes a large one waiting", async () => {
    const enter = roomOf(10);
    const order: string[] = [];
    const come = async (name: string, share: number) => {
      const leave = await enter(share);
      order.push(name);
      return leave;
    };
    const leaveFirst = await come("first", 6);
    const large = come("large", 8);
    const small = come("small", 2);
    await Promise.resolve();
    expect(order).toEqual(["first"]);
    leaveFirst();
    const leaveLarge = await large;
    await small;
    expect(order).toEqual(["first", "large", "small"]);
    leaveLarge();
    // More than the room is the whole of it, alone.
    const whole = come("whole", 50);
    await Promise.resolve();
    expect(order).toHaveLength(3);
    (await small)();
    await whole;
    expect(order.at(-1)).toBe("whole");
  });

  it("is whole again once every page left it, whatever their sizes and their order", async () => {
    const enter = roomOf(900);
    const pages = [844, 852, 1_600].map((height) =>
      megabytesOf(390 * height * (SCREEN_LIMITS.smallWidth / 390) ** 2),
    );
    const [first, second, third] = await Promise.all(pages.map(enter));
    for (const leave of [second, first, third]) leave?.();
    // One that asks for the whole of it would wait for good on what a sum of fractions lost.
    expect(await enter(900)).toBeFunction();
  });
});
