import type { Page } from "@playwright/test";
import { type BoardCanvas, drag, type Rect, viewOf } from "./board-canvas";
import { sql } from "./db";
import { type Account, expect, test } from "./fixtures";
import { apiWrite, newBoard, pressHistory, t } from "./helpers";
import { seedScreens } from "./seed-screens";

/** The hand's and the keyboard's gestures on a board. */

type Placed = Rect & { id: string; parentId: string | null; object: Record<string, unknown> };

interface Seed extends Rect {
  id: string;
  kind: "section" | "object";
}

const seed = (x: number, y: number, w: number, h: number, kind: Seed["kind"] = "object"): Seed => ({
  id: crypto.randomUUID(),
  kind,
  x,
  y,
  w,
  h,
});

/**
 * A board that holds these boxes, each over the one before, open. `at` is a point of one of them in the window, from its middle
 * unless told in parts of its sides; `held` what the page keeps of its things.
 */
async function openWith(canvas: BoardCanvas, account: Account, seeds: readonly Seed[]) {
  const { page } = canvas;
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await apiWrite(page, organizationId, `/api/v1/pages/${board.page.id}/changes`, {
    changes: seeds.map(({ kind, ...one }, layer) =>
      kind === "section"
        ? { op: "create", kind: "zone", name: "Parcours", ...one }
        : { op: "create", kind, object: { kind: "shape", shape: "rectangle", layer }, ...one },
    ),
  });
  await canvas.open(board.id);
  await page
    .getByRole("button", { name: t("en", "boards.board.tools.select"), exact: true })
    .click();
  const view = await viewOf(page);
  const pointOf = (x: number, y: number): [number, number] => [
    view.left + (x + view.x) * view.zoom,
    view.top + (y + view.y) * view.zoom,
  ];
  const at = ({ x, y, w, h }: Rect, across = 0.5, down = 0.5) =>
    pointOf(x + w * across, y + h * down);
  const held = async () =>
    await sql()<Placed[]>`
      select n.id, n.x, n.y, n.w, n.h, n.parent_id as "parentId", n.object
      from board_node n join board_page p on p.id = n.page_id
      where p.board_id = ${board.id} and n.archived_at is null
    `;
  const one = async ({ id }: Seed) => (await held()).find((node) => node.id === id);
  const place = async (of: Seed) => {
    const now = await one(of);
    return now && [Math.round(now.x), Math.round(now.y)];
  };
  return { view, pointOf, at, held, one, place };
}

const places = (page: Page, all: readonly (() => Promise<unknown>)[], expected: unknown[]) =>
  expect
    .poll(() => Promise.all(all.map((one) => one())), { timeout: 10_000, message: page.url() })
    .toEqual(expected);

test("a marquee, Shift-click and select-all say what the arrow keys move; copies are made by key and by hand, and undone", async ({
  page,
  account,
  canvas,
  context,
}) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const [a, b, c] = [seed(0, 0, 160, 100), seed(240, 0, 160, 100), seed(480, 170, 160, 100)];
  const board = await openWith(canvas, account, [a, b, c]);
  const all = [a, b, c].map((one) => () => board.place(one));
  const count = async () => (await board.held()).length;

  // Around the first two, from the bare page.
  await drag(page, board.pointOf(-30, -30), board.pointOf(430, 130));
  await page.keyboard.press("ArrowRight");
  await places(page, all, [
    [1, 0],
    [241, 0],
    [480, 170],
  ]);
  await page.keyboard.down("Shift");
  await page.mouse.click(...board.at(c));
  await page.keyboard.up("Shift");
  await page.keyboard.press("ArrowDown");
  await places(page, all, [
    [1, 1],
    [241, 1],
    [480, 171],
  ]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ArrowLeft");
  await places(page, all, [
    [0, 1],
    [240, 1],
    [479, 171],
  ]);

  // One, duplicated by its key, then removed; copied, pasted and taken back; cut and given back.
  await page.mouse.click(...board.pointOf(560, 380));
  await page.mouse.click(...board.at(b));
  await page.keyboard.press("ControlOrMeta+d");
  await expect.poll(count).toBe(4);
  await page.keyboard.press("Delete");
  await expect.poll(count).toBe(3);
  await page.mouse.click(...board.at(b));
  await page.keyboard.press("ControlOrMeta+c");
  await page.mouse.move(...board.pointOf(320, 300));
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(count).toBe(4);
  await pressHistory(page, "undo");
  await expect.poll(count).toBe(3);
  await page.mouse.click(...board.at(b));
  await page.keyboard.press("ControlOrMeta+x");
  await expect.poll(count).toBe(2);
  await pressHistory(page, "undo");
  await expect.poll(count).toBe(3);

  // Dragged with Alt, it leaves one where it was and lays another where it is let go.
  const from = board.at(b);
  await page.mouse.move(...from);
  await page.keyboard.down("Alt");
  await page.mouse.down();
  await page.mouse.move(from[0] + 30, from[1] + 200, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect.poll(count).toBe(4);
  const { zoom } = board.view;
  const [right, down] = [240 + 30 / zoom, 1 + 200 / zoom];
  const isNear = (px: number, py: number) => (node: Placed) =>
    Math.hypot(node.x - px, node.y - py) < 12 / zoom;
  const left = await board.held();
  expect([left.filter(isNear(240, 1)).length, left.filter(isNear(right, down)).length]).toEqual([
    1, 1,
  ]);
});

test("a corner resizes, a group moves whole until it is let go, a lock holds, and an order is one past the next", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const [a, b, over] = [seed(0, 0, 160, 100), seed(300, 0, 160, 100), seed(380, 50, 160, 100)];
  const board = await openWith(canvas, account, [a, b, over]);

  await page.mouse.click(...board.at(a));
  const grip = board.at(a, 1, 1);
  await drag(page, grip, [grip[0] + 36, grip[1] + 135]);
  const { zoom } = board.view;
  const size = async () => {
    const now = await board.one(a);
    return now && [now.x, now.y, now.w, now.h].map(Math.round);
  };
  const grown = [0, 0, Math.round(160 + 36 / zoom), Math.round(100 + 135 / zoom)];
  await expect.poll(size, { timeout: 10_000 }).toEqual(grown);
  await pressHistory(page, "undo");
  await expect.poll(size, { timeout: 10_000 }).toEqual([0, 0, 160, 100]);

  // Two in a group: one dragged brings the other.
  const both = [() => board.place(a), () => board.place(b)];
  await page.mouse.click(...board.at(a));
  await page.keyboard.down("Shift");
  await page.mouse.click(...board.at(b, 0.2));
  await page.keyboard.up("Shift");
  await page.keyboard.press("ControlOrMeta+g");
  await expect.poll(async () => (await board.one(a))?.object.group).toHaveLength(1);
  await page.mouse.click(...board.pointOf(200, 260));
  const down = Math.round(170 / zoom);
  const drop = ([left, top]: [number, number]): [number, number] => [left, top + 170];
  await drag(page, board.at(a), drop(board.at(a)));
  await places(page, both, [
    [0, down],
    [300, down],
  ]);
  await pressHistory(page, "undo");
  await places(page, both, [
    [0, 0],
    [300, 0],
  ]);
  await page.mouse.click(...board.pointOf(200, 260));
  await page.mouse.click(...board.at(a));
  await page.keyboard.press("ControlOrMeta+Shift+g");
  await expect.poll(async () => (await board.one(a))?.object.group).toBeUndefined();
  await page.mouse.click(...board.pointOf(200, 260));
  await drag(page, board.at(a), drop(board.at(a)));
  await places(page, both, [
    [0, down],
    [300, 0],
  ]);
  await pressHistory(page, "undo");
  await places(page, both, [
    [0, 0],
    [300, 0],
  ]);

  // Locked, a press goes through it.
  await page.mouse.click(...board.at(a));
  await page.keyboard.press("ControlOrMeta+Shift+l");
  await expect.poll(async () => (await board.one(a))?.object.locked).toBe(true);
  await page.mouse.click(...board.pointOf(200, 260));
  await drag(page, board.at(a), drop(board.at(a)));

  // Sent one step back, what lay over the other lies under it.
  const isOver = async () =>
    Number((await board.one(over))?.object.layer ?? 0) -
    Number((await board.one(b))?.object.layer ?? 0);
  await page.mouse.click(...board.at(over, 0.8, 0.8));
  await page.keyboard.press("ControlOrMeta+[");
  await expect.poll(isOver).toBeLessThan(0);
  await page.keyboard.press("ControlOrMeta+]");
  await expect.poll(isOver).toBeGreaterThanOrEqual(0);
  expect(await board.place(a)).toEqual([0, 0]);
});

test("a drag snaps beside what is near, unless ⌘ is held; an arrow keeps to what it joins; a section takes in what is dropped on it", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const [a, b] = [seed(0, 0, 160, 100), seed(300, 230, 160, 100)];
  const zone = seed(560, 0, 320, 330, "section");
  const board = await openWith(canvas, account, [a, b, zone]);
  const { zoom } = board.view;

  // Let go 4 pixels under the first one's top, it is laid level with it; with the key, where it is.
  const from = board.at(b);
  const near: [number, number] = [from[0], from[1] - 230 * zoom + 4];
  await drag(page, from, near);
  await expect.poll(() => board.place(b), { timeout: 10_000 }).toEqual([300, 0]);
  await pressHistory(page, "undo");
  await expect.poll(() => board.place(b), { timeout: 10_000 }).toEqual([300, 230]);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.move(...near, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up("ControlOrMeta");
  await expect.poll(() => board.place(b), { timeout: 10_000 }).toEqual([300, Math.round(4 / zoom)]);
  await pressHistory(page, "undo");
  await expect.poll(() => board.place(b), { timeout: 10_000 }).toEqual([300, 230]);

  // An arrow drawn from beside one to beside the other names both, and its end goes where the second does.
  await page
    .getByRole("button", { name: t("en", "boards.board.tools.arrow"), exact: true })
    .click();
  await drag(page, board.at(a, 1.02), board.at(b, 0.5, -0.03));
  const arrow = async () => (await board.held()).find(({ object }) => object?.kind === "arrow");
  await expect
    .poll(async () => {
      const { fromId, toId } = (await arrow())?.object ?? {};
      return [fromId, toId];
    })
    .toEqual([a.id, b.id]);
  await page
    .getByRole("button", { name: t("en", "boards.board.tools.select"), exact: true })
    .click();
  const was = await arrow();
  const inside = board.at(zone, 0.5, 0.6);
  await drag(page, board.at(b, 0.7, 0.8), inside);
  await expect
    .poll(async () => ((await arrow())?.w ?? 0) - (was?.w ?? 0), { timeout: 10_000 })
    .toBeGreaterThan(100);
  await expect.poll(async () => (await board.one(b))?.parentId, { timeout: 10_000 }).toBe(zone.id);

  // The section moved by its name takes it along; dropped out of it, it is the page's again.
  const kept = await board.place(b);
  const [left, top] = board.at(zone, 0, 0);
  await drag(page, [left + 10, top - 18], [left + 10, top + 42]);
  await expect
    .poll(async () => ((await board.place(b))?.[1] ?? 0) - (kept?.[1] ?? 0), { timeout: 10_000 })
    .toBe(Math.round(60 / zoom));
  const now = await board.one(b);
  if (!now) throw new Error("no box");
  await page.mouse.click(...board.pointOf(200, 300));
  await drag(page, board.at(now, 0.7, 0.8), board.pointOf(200, 300));
  await expect.poll(async () => (await board.one(b))?.parentId, { timeout: 10_000 }).toBeNull();
});

test("the view goes by the wheel, the hand, Space and the middle button, and zooms about the pointer, by key and to all it holds", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const a = seed(0, 0, 400, 300);
  const board = await openWith(canvas, account, [a]);
  /** Where the box's corner stands in the window, and the zoom. */
  const corner = async () => {
    const { left, top, x, y, zoom } = await viewOf(page);
    return [left + x * zoom, top + y * zoom, zoom * 100].map(Math.round);
  };
  const [left = 0, top = 0, zoom = 0] = await corner();
  const moved = (dx: number, dy: number) =>
    expect.poll(corner, { timeout: 10_000 }).toEqual([left + dx, top + dy, zoom]);
  const at = board.pointOf(-60, 150);
  /** Dragged and held still before it is let go: thrown, the board may run on. */
  const pan = async (button: "left" | "middle", dx: number, dy: number) => {
    await page.mouse.move(...at);
    await page.mouse.down({ button });
    await page.mouse.move(at[0] + dx, at[1] + dy, { steps: 6 });
    await page.waitForTimeout(200);
    await page.mouse.up({ button });
  };

  // The wheel goes 1.8 times its own distance, as it was tuned by hand (decision 0040).
  await page.mouse.move(...at);
  await page.mouse.wheel(40, 30);
  await moved(-72, -54);
  await page.mouse.wheel(-40, -30);
  await moved(0, 0);
  await page.keyboard.down("Space");
  await pan("left", 50, 20);
  await page.keyboard.up("Space");
  await moved(50, 20);
  await pan("middle", -50, -20);
  await moved(0, 0);
  await page.keyboard.press("h");
  await pan("left", 30, 40);
  await moved(30, 40);
  await pan("left", -30, -40);
  await moved(0, 0);
  await page.keyboard.press("v");

  // Zoomed about the pointer: the corner under it stays there.
  await page.mouse.move(left, top);
  await page.keyboard.down("ControlOrMeta");
  for (let notch = 0; notch < 3; notch += 1) await page.mouse.wheel(0, 60);
  await page.keyboard.up("ControlOrMeta");
  await expect.poll(async () => (await corner())[2], { timeout: 10_000 }).toBeLessThan(zoom - 10);
  const [x = 0, y = 0, small = 0] = await corner();
  expect(Math.hypot(x - left, y - top)).toBeLessThanOrEqual(2);
  await page.keyboard.press("ControlOrMeta+=");
  await expect.poll(async () => (await corner())[2], { timeout: 10_000 }).toBeGreaterThan(small);
  const [, , large = 0] = await corner();
  await page.keyboard.press("ControlOrMeta+-");
  await expect.poll(async () => (await corner())[2], { timeout: 10_000 }).toBeLessThan(large);
  // All the page in view again, as it opened.
  await page.keyboard.press("Shift+Digit1");
  await expect
    .poll(async () => Math.abs(((await corner())[2] ?? 0) - zoom), { timeout: 10_000 })
    .toBeLessThanOrEqual(2);
});

test("on a touch screen, two fingers move the view and zoom it, and one drags what it is on", async ({
  page,
  account,
  canvas,
}) => {
  const a = seed(0, 0, 400, 300);
  const board = await openWith(canvas, account, [a]);
  const browser = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...at: [number, number][]) =>
    browser.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at.map(([x, y], id) => ({ x, y, id })),
    });
  const { zoom } = board.view;
  const [x, y] = board.pointOf(-60, 150);
  await touch("touchStart", [x, y - 100]);
  await touch("touchStart", [x, y - 100], [x, y + 100]);
  // Half as far apart, then both moved to the right.
  for (let step = 1; step <= 5; step += 1)
    await touch("touchMove", [x, y - 100 + step * 10], [x, y + 100 - step * 10]);
  for (let step = 1; step <= 5; step += 1)
    await touch("touchMove", [x + step * 12, y - 50], [x + step * 12, y + 50]);
  await touch("touchEnd", [x + 60, y - 50]);
  await touch("touchEnd");
  await expect
    .poll(async () => Math.round((await viewOf(page)).zoom * 100))
    .toBe(Math.round(zoom * 50));
  // What was between the fingers follows them, to the pixel.
  const now = await viewOf(page);
  const between = [now.left + (now.x - 60) * now.zoom, now.top + (now.y + 150) * now.zoom];
  const off = Math.hypot((between[0] ?? 0) - x - 60, (between[1] ?? 0) - y);
  expect(off).toBeLessThan(1);
  expect(await board.place(a)).toEqual([0, 0]);

  const view = await viewOf(page);
  const middle: [number, number] = [
    view.left + (view.x + 200) * view.zoom,
    view.top + (view.y + 150) * view.zoom,
  ];
  await touch("touchStart", middle);
  for (let step = 1; step <= 5; step += 1)
    await touch("touchMove", [middle[0] + step * 10, middle[1] + step * 20]);
  await touch("touchEnd");
  await expect
    .poll(() => board.place(a), { timeout: 10_000 })
    .toEqual([Math.round(50 / view.zoom), Math.round(100 / view.zoom)]);
});

test("Shift keeps a proportion and Alt a middle, several stretch together, a letter takes a tool, two presses write, and the keys look closer", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const [a, b] = [seed(0, 0, 160, 100), seed(300, 0, 160, 100)];
  const board = await openWith(canvas, account, [a, b]);
  const { zoom } = board.view;
  const sizeOf = async (of: Seed) => {
    const now = await board.one(of);
    return now && [now.x, now.y, now.w, now.h].map(Math.round);
  };
  const back = async () => {
    await pressHistory(page, "undo");
    for (const one of [a, b])
      await expect
        .poll(() => sizeOf(one), { timeout: 10_000 })
        .toEqual([one.x, one.y, one.w, one.h]);
  };
  const pull = async (of: Rect, dx: number, dy: number, key?: "Shift" | "Alt") => {
    const [x, y] = board.at(of, 1, 1);
    await page.mouse.move(x, y);
    if (key) await page.keyboard.down(key);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 12 });
    await page.mouse.up();
    if (key) await page.keyboard.up(key);
  };

  await page.mouse.click(...board.at(a));
  await pull(a, 73, 21, "Shift");
  await expect.poll(async () => (await sizeOf(a))?.[2], { timeout: 10_000 }).toBeGreaterThan(170);
  const [, , wide = 0, high = 1] = (await sizeOf(a)) ?? [];
  expect(wide / high).toBeCloseTo(1.6, 1);
  await back();
  await page.mouse.click(...board.at(a));
  await pull(a, 37, 29, "Alt");
  await expect.poll(async () => (await sizeOf(a))?.[2], { timeout: 10_000 }).toBeGreaterThan(200);
  const [x = 0, y = 0, w = 0, h = 0] = (await sizeOf(a)) ?? [];
  expect(Math.hypot(x + w / 2 - 80, y + h / 2 - 50)).toBeLessThanOrEqual(1);
  await back();

  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+a");
  await pull({ x: 0, y: 0, w: 460, h: 100 }, 92, 20);
  await expect.poll(async () => (await sizeOf(b))?.[0], { timeout: 10_000 }).toBeGreaterThan(320);
  const [left = -1, , grown = 0] = (await sizeOf(a)) ?? [];
  expect([left, grown > 170]).toEqual([0, true]);
  await back();

  await page.mouse.click(...board.pointOf(200, 260));
  await page.keyboard.press("r");
  await drag(page, board.pointOf(0, 200), board.pointOf(120, 280));
  const drawn = async (kind: string) =>
    (await board.held()).filter(
      ({ id, object }) => object.kind === kind && ![a.id, b.id].includes(id),
    );
  await expect.poll(async () => (await drawn("shape")).length, { timeout: 10_000 }).toBe(1);
  await page.keyboard.press("Escape");
  await page.mouse.dblclick(...board.pointOf(320, 260));
  await page.keyboard.type("Bonjour");
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await drawn("note")).map(({ object }) => object.text), { timeout: 10_000 })
    .toEqual(["Bonjour"]);

  // From afar, the one selected is brought to the middle of the view, never past its own size.
  const zoomNow = async () => (await viewOf(page)).zoom;
  const goFar = async () => {
    for (let step = 0; step < 4; step += 1) await page.keyboard.press("ControlOrMeta+-");
    await expect.poll(zoomNow, { timeout: 10_000 }).toBeLessThan(zoom * 0.8);
  };
  await page.mouse.click(...board.pointOf(200, 160));
  await page.mouse.click(...board.at(a));
  await goFar();
  await page.keyboard.press("Shift+Digit2");
  await expect.poll(zoomNow, { timeout: 10_000 }).toBeCloseTo(1, 2);
  const { width = 0 } = page.viewportSize() ?? {};
  const seen = await viewOf(page);
  expect(Math.abs(seen.left + (seen.x + 80) * seen.zoom - width / 2)).toBeLessThan(40);
  await goFar();
  await page.keyboard.press("ControlOrMeta+0");
  await expect.poll(zoomNow, { timeout: 10_000 }).toBeCloseTo(1, 2);
});

test("BRD-72: a section goes to another page with all it holds, from its menu then cut and pasted, and comes back by an undo", async ({
  page,
  account,
  canvas,
  context,
}) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const organizationId = account.organization?.id ?? "";
  const { boardId, pageId, home, cart } = await seedScreens(page, organizationId);
  const archive = await apiWrite(page, organizationId, `/api/v1/boards/${boardId}/pages`, {
    name: "Archive",
    position: 1,
  });
  const section = seed(-80, -80, 550, 1000, "section");
  // Seen in the section, and the page's own.
  const note = seed(100, 860, 120, 40);
  const shape = { kind: "shape", shape: "rectangle", layer: 1 };
  await apiWrite(page, organizationId, `/api/v1/pages/${pageId}/changes`, {
    changes: [
      { op: "create", ...section, kind: "zone", name: "Parcours" },
      { op: "reparentScreen", id: home, parentId: section.id, x: 0, y: 0 },
      { op: "create", ...note, object: shape },
    ],
  });
  /** Each one's page, and where it stands from the section's corner. */
  const held = async () => {
    const found = await sql()<{ id: string; page: string; x: number; y: number }[]>`
      select id, page_id as page, x, y from board_node where id in ${sql()([section.id, note.id])}
      union all
      select id, page_id as page, x, y from screen where id in ${sql()([home, cart])}
    `;
    const of = (id: string) => found.find((one) => one.id === id);
    const corner = of(section.id);
    return [section.id, home, note.id, cart].map((id) => {
      const one = of(id);
      const from = id === cart ? { x: 0, y: 0 } : corner;
      const name = one?.page === pageId ? "first" : one?.page === archive.id && "Archive";
      return [
        name,
        ...(["x", "y"] as const).map((k) => Math.round(Number(one?.[k]) - Number(from?.[k]))),
      ];
    });
  };
  const on = (name: string) => [
    [name, 0, 0],
    [name, 80, 80],
    [name, 180, 940],
    ["first", 500, 0],
  ];
  const isOn = (name: string) => expect.poll(held, { timeout: 15_000 }).toEqual(on(name));
  await canvas.open(boardId);
  await isOn("first");
  const said = (key: string) => t("en", `boards.board.sent.${key}`);
  const [{ name: first = "" } = {}] = await sql()<{ name: string }[]>`
    select name from board_page where id = ${pageId}
  `;
  const open = async (name: string) => {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("button", { name, exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await canvas.shown();
  };
  // Its name, over its corner.
  const { left, top, x, y, zoom } = await viewOf(page);
  const title = [left + (section.x + x) * zoom + 10, top + (section.y + y) * zoom - 18] as const;

  await page.mouse.click(...title, { button: "right" });
  await page.getByRole("menuitem", { name: said("toPage") }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await isOn("Archive");
  await page.getByRole("button", { name: said("open") }).click();
  await expect(page.getByRole("button", { name: "Archive", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await open(first);
  await pressHistory(page, "undo");
  await isOn("first");
  const place = async () =>
    (
      await sql()<{ x: number; y: number }[]>`select x, y from board_node where id = ${section.id}`
    ).map(({ x, y }) => [Number(x), Number(y)]);
  expect(await place()).toEqual([[section.x, section.y]]);

  // Cut, it waits where it is; pasted on the other page, it lands about the pointer.
  await page.mouse.click(...title);
  await page.keyboard.press("ControlOrMeta+x");
  await expect(page.getByText(said("cut"))).toBeVisible();
  await isOn("first");
  await open("Archive");
  const box = await canvas.surface.boundingBox();
  if (!box) throw new Error("no canvas box");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);
  await page.keyboard.press("ControlOrMeta+v");
  await isOn("Archive");
  await pressHistory(page, "undo");
  await isOn("first");
  expect(await place()).toEqual([[section.x, section.y]]);
});
