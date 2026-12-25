import type { Frame, Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { put, seedScreens } from "../seed-screens";

/**
 * How long a person waits as they edit a screen in place, and whether the outline is on what they
 * point at, in the built app and a headless Chrome (`playwright.config.ts` says what it measures less well):
 *
 *   BOARD_BENCH=1 bun --env-file=.env scripts/test-e2e.ts e2e/perf/edit.bench.spec.ts
 *
 * From the event the hand made in the page (its own time stamp) to the frame painted with its effect,
 * an outline by the board, so what
 * the page, the board and the messages between them take is all in; the compositor's own frame or
 * two, which no page can time, is not. Two versions are compared by a
 * run of each, in turn: the pages' script comes from the API, so each needs its own build.
 */

const TIMES = Number(process.env.BOARD_BENCH_TIMES ?? 20);

// Said of the file, not in the test: a machine without Chrome, the build server, would fail to start it.
test.skip(!process.env.BOARD_BENCH, "the bench runs when BOARD_BENCH asks for it");
test.use({
  channel: "chrome",
  headless: true,
  // Not 2: emulated without a window, a screen's page would miss the pointer (`playwright.config.ts`).
  deviceScaleFactor: 1,
  viewport: { width: 1440, height: 900 },
});

/** What a page is made of that is hard to point at: nested, inline, tiny, turned, laid over. */
const TARGETS = [
  "titre",
  "phrase",
  "mot",
  "carte",
  "carte-titre",
  "icone",
  "tourne",
  "dessous",
  "dessus",
  "liste",
  "ligne",
];
const page = (
  version: number,
) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>
body{margin:0;padding:20px;font:16px/1.5 system-ui;background:#fbfaf7}.carte{margin:16px 0;padding:24px;background:#fff}
.icone{display:inline-block;width:9px;height:9px;background:#c33}.tourne{width:120px;height:40px;margin:30px;background:#7bd;transform:rotate(12deg)}
.pile{position:relative;height:120px}.pile>*{position:absolute;width:140px;height:80px}.dessous{left:0;top:0;background:#ddd}.dessus{left:90px;top:30px;background:#aaa}
.liste{padding:12px;background:#eee}.rang{display:flex;gap:12px}
.leve{flex:1;height:110px;padding:12px;background:#cde;transition:transform .15s}.leve:hover{transform:translateY(-8px)}</style></head><body>
<h1 class="titre">Accueil</h1><p class="phrase">Une phrase avec <b class="mot">un mot</b> en gras dedans.</p>
<div class="carte"><h2 class="carte-titre">Une carte</h2><i class="icone"></i></div>
<div class="tourne"></div><div class="pile"><div class="dessous"></div><div class="dessus"></div></div>
<ul class="liste"><li class="ligne">Première ligne</li></ul>
<div class="rang">${["un", "deux", "trois"].map((n) => `<div class="leve ${n}"><b>Carte</b><br>${n}</div>`).join("")}</div><p id="version">Version ${version}</p>
<script>requestAnimationFrame(()=>requestAnimationFrame(()=>parent.postMessage({type:"bench:painted",version:${version}},"*")))</script></body></html>`;

test("the edit of a screen in place: its delays, and what is outlined", async ({
  page: board,
  account,
}) => {
  test.setTimeout(400_000);
  const seeded = await seedScreens(board, account.organization?.id ?? "");
  const write = (version: number) =>
    put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
      html: page(version),
      title: "Accueil",
    });
  await write(0);
  await board.goto(`/fr/tableaux/${seeded.boardId}`);
  const iframe = board.locator('[data-board-layer="live"] iframe[title="Accueil"]');
  const inside = board.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  await expect(inside.locator("#version")).toBeVisible({ timeout: 20_000 });
  await board.waitForTimeout(3000);
  const frame = await (await iframe.elementHandle())?.contentFrame();
  if (!frame) throw new Error("the screen has no page");
  await installProbe(frame);
  await installOutlineProbe(board);

  /** Where an element is pointed at in the window: a place of it nothing of its own covers. */
  const placeOf = async (name: string, edge: boolean | "foot" = false) => {
    const box = await iframe.boundingBox();
    const at = await frame.evaluate(([n, e]) => window.__bench.place(n, e), [name, edge] as const);
    if (!box) throw new Error("the screen has no place on the display");
    const scale = box.width / at.width;
    return { x: box.x + at.x * scale, y: box.y + at.y * scale };
  };
  const scaleOf = async () => {
    const box = await iframe.boundingBox();
    return (box?.width ?? 0) / (await frame.evaluate(() => innerWidth));
  };
  const off = async () => {
    const box = await iframe.boundingBox();
    await board.mouse.move((box?.x ?? 0) - 40, (box?.y ?? 0) + 60);
    await board.waitForTimeout(120);
  };
  /** Where the elements stand in the window, each by its name. */
  const standing = async () => {
    const box = await iframe.boundingBox();
    if (!box) throw new Error("the screen has no place on the display");
    const { width, rects } = await frame.evaluate(() => window.__bench.rects());
    const scale = box.width / width;
    return new Map(
      rects.map(([name, [x, y, w, h]]) => [
        name,
        [box.x + x * scale, box.y + y * scale, w * scale, h * scale] as Rect,
      ]),
    );
  };
  /** The moment, on the wall clock, the board has painted an outline on an element, -1 for never. */
  const shownOn = (outline: string, at: Rect) =>
    board.evaluate(([line, rect]) => window.__outlines.shown(line, rect), [outline, at] as const);
  /** From the page's next event of a type to the frame the board painted with an outline on an element. */
  const until = async (type: string, outline: string, name: string) => {
    const at = (await standing()).get(name);
    if (!at) throw new Error(`no ${name}`);
    const [from, to] = [
      frame.evaluate((one) => window.__bench.next(one), type),
      shownOn(outline, at),
    ];
    return {
      waited: Promise.all([from, to]).then(([a, b]) => (a < 0 || b < 0 ? -1 : b - a)),
    };
  };
  /** The name of the element under the board's outline of what is pointed at. */
  const outlined = async () => {
    const line = await board.evaluate(() => window.__outlines.on("hover"));
    if (!line) return "nothing";
    for (const [name, at] of await standing())
      if (at.every((side, k) => Math.abs(side - (line[k] ?? 0)) < 1)) return name;
    return "another";
  };
  const changes = () => board.evaluate(() => window.__outlines.changes(1200));
  const figures: Record<string, number[]> = {};
  const note = (name: string, ms: number) => {
    figures[name] ??= [];
    figures[name].push(ms);
  };

  // From one element of the page to another.
  const title = await placeOf("titre");
  const card = await placeOf("carte-titre");
  await board.mouse.move(title.x, title.y, { steps: 10 });
  await board.waitForTimeout(200);
  // On a loaded machine the page is handed the pointer at the last of these moves, and sees none.
  await expect(async () => {
    await board.mouse.move(title.x + 1, title.y);
    await board.mouse.move(title.x, title.y);
    await expect(board.locator('[data-board-layer="marks"] [data-boardy="hover"]')).toBeVisible({
      timeout: 200,
    });
  }).toPass({ timeout: 10_000 });
  for (let i = 0; i < TIMES; i++) {
    const [name, at] = i % 2 ? (["titre", title] as const) : (["carte-titre", card] as const);
    const { waited } = await until("pointermove", "hover", name);
    await board.mouse.move(at.x, at.y);
    note("hover to outline", await waited);
    await board.waitForTimeout(40);
  }

  // From the board onto the page, the hand still moving: the board hands its pointer over first.
  const titleAt = (await standing()).get("titre");
  if (!titleAt) throw new Error("no titre");
  for (let i = 0; i < TIMES; i++) {
    await off();
    const from = board.evaluate(
      () =>
        new Promise<number>((done) =>
          addEventListener(
            "pointermove",
            (event) => done(performance.timeOrigin + event.timeStamp),
            { capture: true, once: true },
          ),
        ),
    );
    const shown = shownOn("hover", titleAt);
    let over = false;
    void shown.then(() => {
      over = true;
    });
    for (let k = 0; !over && k < 100; k++)
      await board.mouse.move(title.x + (k % 2), title.y).then(() => board.waitForTimeout(8));
    const [end, start] = await Promise.all([shown, from]);
    note("board to outline", end < 0 ? -1 : end - start);
  }

  // A press, released on an element.
  for (let i = 0; i < TIMES; i++) {
    const [name, at] = i % 2 ? (["titre", title] as const) : (["carte-titre", card] as const);
    await board.mouse.move(at.x, at.y);
    const { waited } = await until("pointerup", "selection", name);
    await board.mouse.down();
    await board.mouse.up();
    note("click to selection", await waited);
    // Longer than a double press: the next one selects, and types in nothing.
    await board.waitForTimeout(600);
  }

  // Words typed.
  await board.mouse.dblclick(title.x, title.y);
  await expect(inside.locator("h1[contenteditable]")).toHaveCount(1);
  for (let i = 0; i < TIMES; i++) {
    const waited = frame.evaluate(() => window.__bench.typed());
    await board.keyboard.press("a");
    note("key to letter", await waited);
    await board.waitForTimeout(40);
  }
  const kept = board.waitForResponse((answer) => answer.url().includes("/edits"));
  await board.keyboard.press("Escape");
  await kept;
  await board.keyboard.press("Escape");
  await board.keyboard.press("Escape");
  await off();

  // What is outlined, each element pointed at in its middle and at a pixel of its edge, from afar
  // and close: the pointer comes from the board in one move, then moves by a pixel.
  const wrong: string[] = [];
  let [aimed, still] = [0, 0];
  for (const zoom of ["whole", "close"] as const) {
    if (zoom === "close") {
      const at = await placeOf("carte-titre");
      await board.mouse.move(at.x, at.y);
      await board.keyboard.down("Meta");
      await board.mouse.wheel(0, -60);
      await board.keyboard.up("Meta");
      await board.waitForTimeout(800);
    }
    for (const name of TARGETS)
      for (const edge of [false, true]) {
        const at = await placeOf(name, edge);
        const { width, height } = board.viewportSize() ?? { width: 0, height: 0 };
        if (at.x < 0 || at.y < 60 || at.x > width || at.y > height - 80) continue;
        await off();
        await board.mouse.move(at.x, at.y);
        await board.waitForTimeout(150);
        aimed++;
        if ((await outlined()) === name) still++;
        await board.mouse.move(at.x + 0.5, at.y);
        await board.waitForTimeout(60);
        const got = await outlined();
        if (got !== name) wrong.push(`${name}${edge ? " (edge)" : ""}, ${zoom}: ${got}`);
      }
  }

  // At half size, a hand that slips by 3 px as it presses: a click all the same.
  for (let i = 0; i < 40; i++) {
    const scale = await scaleOf();
    if (Math.abs(scale - 0.5) < 0.04) break;
    const at = await placeOf("carte-titre");
    await board.mouse.move(at.x, at.y);
    await board.keyboard.down("Meta");
    await board.mouse.wheel(0, scale > 0.5 ? 8 : -8);
    await board.keyboard.up("Meta");
    await board.waitForTimeout(400);
  }
  expect(Math.abs((await scaleOf()) - 0.5), "the view stands at half size").toBeLessThan(0.04);
  const half = { titre: await placeOf("titre"), "carte-titre": await placeOf("carte-titre") };
  for (let i = 0; i < TIMES; i++) {
    const name = i % 2 ? "titre" : "carte-titre";
    const at = half[name];
    await board.mouse.move(at.x, at.y);
    await board.waitForTimeout(100);
    const { waited } = await until("pointerup", "selection", name);
    await board.mouse.down();
    await board.mouse.move(at.x + 3, at.y, { steps: 3 });
    await board.mouse.up();
    note("click that slips 3 px", await waited);
    await board.waitForTimeout(600);
  }

  // How often the outline changes on cards that rise under the pointer: held still at the foot of
  // one, which leaves it as it rises, then across three.
  const held: number[] = [];
  const across: number[] = [];
  for (let i = 0; i < 5; i++) {
    const foot = await placeOf("un", "foot");
    await off();
    await board.mouse.move(foot.x, foot.y - 8, { steps: 4 });
    await board.mouse.move(foot.x, foot.y);
    const still = changes();
    await board.waitForTimeout(1250);
    held.push(await still);
    await off();
    const [first, last] = [await placeOf("un"), await placeOf("trois")];
    const crossed = changes();
    for (let k = 0; k <= 60; k++) {
      await board.mouse.move(first.x + ((last.x - first.x) * k) / 60, first.y);
      await board.waitForTimeout(12);
    }
    across.push(await crossed);
  }

  // An agent's write, from the API's answer to its page painted and shown.
  await board.evaluate(() => {
    const seen = new Map<number, number>();
    Object.assign(window, { __painted: seen });
    addEventListener("message", ({ data, source }) => {
      if (data?.type !== "bench:painted") return;
      const look = () => {
        const shown = [...document.querySelectorAll("iframe")].find(
          (one) => one.contentWindow === source,
        );
        if (shown && getComputedStyle(shown).opacity === "1") seen.set(data.version, Date.now());
        else requestAnimationFrame(look);
      };
      look();
    });
  });
  for (let version = 1; version <= TIMES / 2; version++) {
    await write(version);
    const answered = Date.now();
    const at = await board.waitForFunction(
      (v) => (window as unknown as { __painted: Map<number, number> }).__painted.get(v),
      version,
      { timeout: 10_000 },
    );
    note("agent's write to page", Number(await at.jsonValue()) - answered);
    await board.waitForTimeout(700);
  }

  console.table(
    Object.fromEntries(
      Object.entries(figures).map(([name, all]) => {
        const sorted = all.filter((ms) => ms >= 0).sort((a, b) => a - b);
        const part = (share: number) =>
          Math.round(sorted[Math.floor((sorted.length - 1) * share)] ?? 0);
        return [
          name,
          {
            "median ms": part(0.5),
            "95 % ms": part(0.95),
            "worst ms": part(1),
            never: `${all.length - sorted.length} of ${all.length}`,
          },
        ];
      }),
    ),
  );
  console.table({
    "outlined the element pointed at": `${aimed - wrong.length} of ${aimed}`,
    "outlined with no second move": `${still} of ${aimed}`,
  });
  console.log("Changes of the outline in 1.2 s, five times each:", {
    "pointer still at a card's foot": held,
    "across three cards": across,
  });
  if (wrong.length) console.table(wrong);
  expect(aimed).toBeGreaterThan(TARGETS.length * 2);
});

/** Left, top, width and height. */
type Rect = [number, number, number, number];

declare global {
  interface Window {
    /** In the screen's page. */
    __bench: {
      /** When the next event of a type was made, on the wall clock, -1 for never. */
      next: (type: string) => Promise<number>;
      /** From the next key pressed to the frame painted with its letter. */
      typed: () => Promise<number>;
      /** Where what shows of each target stands in the page, and the page's width. */
      rects: () => { width: number; rects: [name: string, at: Rect][] };
      place: (name: string, edge: boolean | "foot") => { x: number; y: number; width: number };
    };
    /** In the board's. */
    __outlines: {
      on: (outline: string) => Rect | null;
      /** The moment, on the wall clock, an outline is painted there, -1 for never. */
      shown: (outline: string, at: Rect) => Promise<number>;
      /** How many painted frames, over a time, show the outline elsewhere than the one before. */
      changes: (during: number) => Promise<number>;
    };
  }
}

function installOutlineProbe(board: Page): Promise<void> {
  return board.evaluate(() => {
    const on = (outline: string): Rect | null => {
      const line = document.querySelector<HTMLElement>(
        `[data-board-layer="marks"] [data-boardy="${outline}"]`,
      );
      if (line?.style.display !== "block") return null;
      const { left, top, width, height } = line.getBoundingClientRect();
      return [left, top, width, height];
    };
    window.__outlines = {
      on,
      shown: (outline, at) =>
        new Promise((done) => {
          const end = performance.now() + 2000;
          const look = () => {
            const line = on(outline);
            if (line?.every((side, k) => Math.abs(side - (at[k] ?? 0)) < 1)) {
              const { port1, port2 } = new MessageChannel();
              port1.onmessage = () => done(performance.timeOrigin + performance.now());
              port2.postMessage(null);
            } else if (performance.now() > end) done(-1);
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
      changes: (during) =>
        new Promise((done) => {
          const look = () =>
            on("hover")
              ?.map((side) => side.toFixed(1))
              .join() ?? "nothing";
          const end = performance.now() + during;
          let [seen, count] = [look(), 0];
          const step = () => {
            const now = look();
            if (now !== seen) count++;
            seen = now;
            if (performance.now() < end) requestAnimationFrame(step);
            else done(count);
          };
          requestAnimationFrame(step);
        }),
    };
  });
}

function installProbe(frame: Frame): Promise<void> {
  return frame.evaluate((names) => {
    const of = (name: string) => {
      const found = document.querySelector<HTMLElement>(`.${name}`);
      if (!found) throw new Error(`no ${name}`);
      return found;
    };
    /** Resolves once a frame that held the condition has been painted. */
    const painted = (holds: () => boolean) =>
      new Promise<void>((done) => {
        const look = () => {
          if (!holds()) {
            requestAnimationFrame(look);
            return;
          }
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => done();
          port2.postMessage(null);
        };
        requestAnimationFrame(look);
      });
    const next = (type: string) =>
      new Promise<number>((done) =>
        addEventListener(type, (event) => done(event.timeStamp), { capture: true, once: true }),
      );
    const orNever = (measured: Promise<number>) =>
      Promise.race([measured, new Promise<number>((done) => setTimeout(done, 2000, -1))]);
    window.__bench = {
      next: (type) => orNever(next(type).then((at) => performance.timeOrigin + at)),
      rects: () => ({
        width: innerWidth,
        rects: names.map((name) => {
          const box = of(name).getBoundingClientRect();
          const [left, top] = [Math.max(box.left, 0), Math.max(box.top, 0)];
          const [right, bottom] = [
            Math.min(box.right, innerWidth),
            Math.min(box.bottom, innerHeight),
          ];
          return [name, [left, top, right - left, bottom - top]];
        }),
      }),
      typed: () => {
        const before = document.querySelector("h1")?.textContent;
        return orNever(
          next("keydown").then(async (from) => {
            await painted(() => document.querySelector("h1")?.textContent !== before);
            return performance.now() - from;
          }),
        );
      },
      place: (name, edge) => {
        const element = of(name);
        const box = element.getBoundingClientRect();
        const spots = edge
          ? [
              [box.left + 1, box.top + box.height / 2],
              [box.left + box.width / 2, box.top + 1],
            ]
          : [0.5, 0.25, 0.75, 0.1, 0.9].flatMap((x) =>
              [0.5, 0.25, 0.1, 0.9].map((y) => [
                box.left + box.width * x,
                box.top + box.height * y,
              ]),
            );
        if (edge === "foot")
          return { x: box.left + box.width / 2, y: box.bottom - 2, width: innerWidth };
        const free = spots.find(([x = 0, y = 0]) => document.elementFromPoint(x, y) === element);
        const [x = 0, y = 0] = free ?? spots[0] ?? [];
        return { x, y, width: innerWidth };
      },
    };
  }, TARGETS);
}
