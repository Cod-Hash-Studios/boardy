import type { Page } from "@playwright/test";
import { BoardCanvas, drag, viewOf } from "./board-canvas";
import { readInvitationId, sql } from "./db";
import { type Account, expect, test } from "./fixtures";
import { apiWrite, newBoard, pressHistory, t } from "./helpers";
import { seedScreens } from "./seed-screens";

/** What the browser writes of a board's page from now on. */
function writesOf(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/\/pages\/[^/]+\/changes$/.test(new URL(request.url()).pathname))
      writes.push(request.postData() ?? "");
  });
  return writes;
}

interface Kept {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  object: {
    angle?: number;
    text?: string;
    points?: unknown[];
    label?: { text: string; at?: number };
  };
}

/**
 * A board of its own that holds what `changes` make, open on its page: `at` is a point of the board
 * in the window, `kept` what the page keeps of a thing, by its id.
 */
async function openWith(page: Page, account: Account, changes: readonly object[]) {
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await apiWrite(page, organizationId, `/api/v1/pages/${board.page.id}/changes`, {
    changes: changes.map((change) => ({ op: "create", kind: "object", ...change })),
  });
  const canvas = new BoardCanvas(page);
  await canvas.open(board.id);
  const view = await viewOf(page);
  const at = (x: number, y: number): [number, number] => [
    view.left + (view.x + x) * view.zoom,
    view.top + (view.y + y) * view.zoom,
  ];
  const all = () =>
    sql()<Kept[]>`
      select n.id, n.x, n.y, n.w, n.h, n.object
      from board_node n join board_page p on p.id = n.page_id
      where p.board_id = ${board.id} and n.archived_at is null
    `;
  const kept = async (id: string) => (await all()).find((one) => one.id === id);
  return { canvas, at, all, kept };
}

test("a board's live pages, one that arrives, a screen moved, kept and undone", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const writes = writesOf(page);

  await page.goto(`/fr/tableaux/${seeded.boardId}`);
  const board = page.getByRole("application");
  const home = board.locator('iframe[title="Accueil"]');
  await expect(home).toHaveAttribute("sandbox", "allow-scripts", { timeout: 30_000 });
  await expect(board.frameLocator('iframe[title="Accueil"]').getByRole("heading")).toHaveText(
    "Accueil",
  );
  // The canvas over them, which draws all the rest.
  await expect(board.locator("canvas")).toHaveCount(1);
  // The images are cut in a worker of the app's own, which the page's policy lets start.
  expect(page.workers().map((worker) => new URL(worker.url()).origin)).toEqual([
    new URL(page.url()).origin,
  ]);

  // A screen written while the board is open comes by itself, the others left as they are.
  const src = await home.getAttribute("src");
  await seeded.write("compte.html", "Compte", 1000);
  await expect(board.locator('iframe[title="Compte"]')).toBeAttached({ timeout: 20_000 });
  expect(await home.getAttribute("src")).toBe(src);

  // A wheel moves the page, and writes nothing.
  const left = async () => Math.round((await home.boundingBox())?.x ?? 0);
  const before = await left();
  await page.mouse.move(700, 500);
  await page.mouse.wheel(100, 0);
  await expect.poll(left).toBe(before - 180);
  expect(writes).toEqual([]);

  // A screen dragged takes its live page with it, and is written once, as it is let go. Its page has
  // the pointer once what it aims at there is outlined.
  const title = await board
    .frameLocator('iframe[title="Accueil"]')
    .getByRole("heading")
    .boundingBox();
  if (!title) throw new Error("the screen is not on the page");
  const [x, y] = [title.x + title.width / 4, title.y + title.height / 2];
  await page.mouse.move(x, y);
  await expect(page.locator('[data-boardy="hover"]')).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 90, { steps: 5 });
  await expect.poll(left).toBeGreaterThan(before - 180 + 30);
  expect(writes).toEqual([]);
  await page.mouse.up();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toContain("moveScreen");
  const moved = await left();

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(left).toBe(before - 180);
  await expect.poll(() => writes.length).toBe(2);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(left).toBe(moved);
  await expect(page.getByText(t("fr", "boards.board.loadError"))).toBeHidden();
});

test("who may only look moves the view, and writes nothing", async ({
  page,
  account,
  signUp,
  newContext,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const other = await newContext();
  const looking = await other.newPage();
  const viewer = await signUp({ name: "Julian", organization: null }, other);
  await apiWrite(page, organizationId, "/api/v1/shares", {
    target: { kind: "board", id: seeded.boardId },
    email: viewer.email,
    access: "view",
  });
  await looking.goto("/fr/dashboard");
  const { origin } = new URL(looking.url());
  for (const [path, data] of [
    [
      "/api/auth/organization/accept-invitation",
      { invitationId: await readInvitationId(viewer.email) },
    ],
    ["/api/auth/organization/set-active", { organizationId }],
  ] as const) {
    const answer = await other.request.post(path, { data, headers: { origin } });
    expect(answer.status(), path).toBe(200);
  }
  const writes = writesOf(looking);

  await looking.goto(`/fr/tableaux/${seeded.boardId}`);
  const board = looking.getByRole("application");
  const home = board.locator('iframe[title="Accueil"]');
  const cart = board.locator('iframe[title="Panier"]');
  await expect(home).toBeAttached({ timeout: 30_000 });
  await expect(cart).toBeAttached();
  await expect(looking.getByRole("toolbar")).toHaveCount(0);
  const leftOf = async (screen: typeof home) => Math.round((await screen.boundingBox())?.x ?? 0);
  const [homeAt, cartAt] = [await leftOf(home), await leftOf(cart)];

  // A drag begun on a screen moves the view: both screens go together, neither is taken.
  const place = await home.boundingBox();
  if (!place) throw new Error("the screen is not on the page");
  const [x, y] = [place.x + place.width / 2, place.y + place.height / 2];
  // At rest there first, as a hand is: the page is handed the pointer by a message.
  await looking.mouse.move(x, y);
  await looking.waitForTimeout(300);
  await looking.mouse.down();
  await looking.mouse.move(x + 60, y + 40, { steps: 5 });
  // Held still before it is let go: thrown, the board would run on.
  await looking.waitForTimeout(200);
  await looking.mouse.up();
  await expect.poll(() => leftOf(home)).toBe(homeAt + 60);
  expect(await leftOf(cart)).toBe(cartAt + 60);

  // The editor's keys do nothing here; the wheel after them is drawn, so they had their turn.
  for (const key of ["ControlOrMeta+a", "ControlOrMeta+d", "Backspace", "ControlOrMeta+z"])
    await looking.keyboard.press(key);
  await looking.mouse.wheel(100, 0);
  // Read of the other screen: the page a wheel began in waits under the pointer until it moves.
  await expect.poll(() => leftOf(cart)).toBe(cartAt + 60 - 180);
  await expect(home).toBeAttached();
  expect(writes).toEqual([]);
});

test("words pasted are a text, a part of it leads to a page, and a zone is renamed as one", async ({
  page,
  account,
  context,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await page.goto(`/fr/tableaux/${board.id}`);
  await expect(page.locator("[data-board-canvas] canvas")).toBeVisible({ timeout: 30_000 });
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const [x, y] = [area.x + 300, area.y + 300];
  const kept = async () =>
    (
      await sql()<{ text: string; marks: string | null }[]>`
        select n.object->>'text' as text, n.object->>'marks' as marks
        from board_node n join board_page p on p.id = n.page_id
        where p.board_id = ${board.id} and n.object->>'kind' = 'note' and n.archived_at is null
      `
    )[0];

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("\nLire la suite\n"));
  await page.mouse.move(x, y);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(kept, { timeout: 15_000 }).toEqual({ text: "Lire la suite", marks: null });

  // All its words are selected as it is written on: the link is theirs.
  await page.mouse.dblclick(x + 20, y + 12);
  await expect(page.locator("[data-board-words]")).toBeFocused();
  const words = (key: string) => t("fr", `boards.board.words.${key}`);
  await expect(page.getByRole("toolbar", { name: words("bar") })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("textbox", { name: words("address") }).fill("https://codhash.test/lire");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: words("openLink") })).toHaveAttribute(
    "href",
    "https://codhash.test/lire",
  );
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await kept())?.marks).toContain("https://codhash.test/lire");

  // Pressed with the key held they open it in a tab of its own; pressed alone they are selected.
  const opened: string[] = [];
  await context.route("https://codhash.test/**", (route) =>
    route.fulfill({ body: "Lire", contentType: "text/plain" }),
  );
  context.on("page", (tab) => opened.push(tab.url()));
  await page.mouse.click(x + 20, y + 12);
  expect(opened).toEqual([]);
  // Its ring is for who comes to the board with Tab.
  expect(
    await page
      .locator("[data-board-canvas]")
      .evaluate((host) => [host === document.activeElement, host.matches(":focus-visible")]),
  ).toEqual([true, false]);
  const tab = context.waitForEvent("page");
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.click(x + 20, y + 12);
  await page.keyboard.up("ControlOrMeta");
  const read = await tab;
  await expect(read).toHaveURL("https://codhash.test/lire");
  expect(await read.evaluate(() => window.opener === null)).toBe(true);
  await read.close();

  await page.getByRole("button", { name: t("fr", "boards.board.tools.section") }).click();
  await page.mouse.move(x, y + 120);
  await page.mouse.down();
  await page.mouse.move(x + 300, y + 260, { steps: 8 });
  await page.mouse.up();
  // Its name is pressed where it is drawn.
  await expect
    .poll(() => new BoardCanvas(page).paintedAs({ x: x + 6, y: y + 120 - 18 }, "--board-level-1"))
    .toBeLessThan(8);
  await page.mouse.dblclick(x + 24, y + 120 - 14);
  await expect(page.getByRole("textbox", { name: words("nameZone") })).toBeFocused();
});

test("with no graphics card, the board is drawn all the same, and edited there", async ({
  page,
  account,
  browserName,
}) => {
  test.skip(
    browserName === "firefox",
    "no journey has one there: `fixtures.ts` closes the sentence",
  );
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "gpu", { value: undefined });
    for (const { prototype } of [HTMLCanvasElement, OffscreenCanvas]) {
      const real = prototype.getContext as (...asked: unknown[]) => unknown;
      const without = function (this: unknown, ...asked: unknown[]) {
        return String(asked[0]).startsWith("webgl") ? null : real.apply(this, asked);
      };
      Object.defineProperty(prototype, "getContext", { value: without });
    }
  });
  const writes = writesOf(page);
  const canvas = new BoardCanvas(page);
  await canvas.open(seeded.boardId);
  await expect(canvas.screenNamed("Accueil")).toBeVisible({ timeout: 20_000 });
  // It is slow there, which is the browser's doing: said, with what to do, until it is closed.
  const slow = page.locator("[data-slot=toast]", {
    hasText: t("fr", "boards.board.noGpu.title"),
  });
  await expect(slow).toContainText(t("fr", "boards.board.noGpu.description"));
  await slow.getByRole("button", { name: t("fr", "common.ui.dismiss") }).click();
  await expect(slow).toHaveCount(0);

  // A shape and the words in it are drawn each its own way: one by its line, the others from an image.
  const area = await canvas.surface.boundingBox();
  if (!area) throw new Error("no canvas box");
  const [x, y] = [area.x + 80, area.y + area.height - 260];
  const line = (by: number) => canvas.inkIn({ x: x + by - 3, y: y + 20, w: 6, h: 30 });
  const words = (by: number) => canvas.inkIn({ x: x + by + 20, y: y + 20, w: 160, h: 80 });
  await page.getByRole("button", { name: t("fr", "boards.board.tools.rectangle") }).click();
  await drag(page, [x, y], [x + 200, y + 120]);
  await expect.poll(() => writes.join()).toContain('"op":"create"');
  expect(await words(0)).toBe(0);
  await page.mouse.dblclick(x + 100, y + 60);
  await expect(canvas.words).toBeFocused();
  await page.keyboard.type("Bonjour");
  await page.keyboard.press("Escape");
  await page.mouse.click(x + 100, y - 60);
  await expect.poll(() => words(0)).toBeGreaterThan(20);
  expect(await line(0)).toBeGreaterThan(20);

  // Taken by its line, it goes with its words, and leaves nothing behind.
  await drag(page, [x, y + 60], [x + 260, y + 60]);
  await page.mouse.click(x + 100, y - 60);
  await expect.poll(() => line(0)).toBe(0);
  expect(await words(0)).toBe(0);
  await expect.poll(() => words(260)).toBeGreaterThan(20);
  expect(await line(260)).toBeGreaterThan(20);
});

test("a shape is turned from beside its corner, taken by the lasso and wiped by the eraser", async ({
  page,
  account,
}) => {
  const [turned, other] = [crypto.randomUUID(), crypto.randomUUID()];
  const box = { object: { kind: "shape", shape: "rectangle" }, y: 0, w: 160, h: 100 };
  const { at, all, kept } = await openWith(page, account, [
    { ...box, id: turned, x: 0 },
    { ...box, id: other, x: 300 },
  ]);
  const angleOf = async () => (await kept(turned))?.object.angle ?? 0;

  await page.mouse.click(...at(80, 50));
  const [x, y] = at(160, 0);
  await drag(page, [x + 12, y - 12], [x + 60, y + 60]);
  await expect.poll(angleOf, { timeout: 10_000 }).toBeGreaterThan(20);
  await pressHistory(page, "undo");
  await expect.poll(angleOf, { timeout: 10_000 }).toBe(0);

  // Round both, then moved by the arrows; the eraser passed over one takes that one alone.
  await page.mouse.click(...at(230, 200));
  await page.keyboard.press("q");
  await page.mouse.move(...at(-30, -30));
  await page.mouse.down();
  for (const [px, py] of [
    [490, -30],
    [490, 130],
    [-30, 130],
    [-30, -20],
  ] as const)
    await page.mouse.move(...at(px, py), { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press("ArrowRight");
  const places = async () => (await all()).map((one) => one.x).sort((a, b) => a - b);
  await expect.poll(places, { timeout: 10_000 }).toEqual([1, 301]);
  await page.keyboard.press("e");
  await drag(page, at(380, -40), at(380, 60));
  await expect.poll(places, { timeout: 10_000 }).toEqual([1]);
  expect((await all()).map(({ id }) => id)).toEqual([turned]);
});

test("a hand bends an arrow and slides an elbow's side, and an arrow wears the words written on it", async ({
  page,
  account,
}) => {
  const [straight, elbow] = [crypto.randomUUID(), crypto.randomUUID()];
  const arrow = { kind: "arrow", fromId: null, toId: null };
  const end = (x: number, y: number) => ({
    points: [
      { x: 0, y: 0 },
      { x, y },
    ],
  });
  const { canvas, at, kept } = await openWith(page, account, [
    {
      id: elbow,
      object: { ...arrow, ...end(300, 200), route: "elbow" },
      x: 0,
      y: 0,
      w: 300,
      h: 200,
    },
    { id: straight, object: { ...arrow, ...end(300, 0) }, x: 0, y: 400, w: 300, h: 0 },
  ]);
  const pointsOf = async (id: string) => (await kept(id))?.object.points;

  // Its upright side goes where it is put, and a level one is made from there to its end.
  await page.mouse.click(...at(300, 100));
  await drag(page, at(300, 100), at(220, 100));
  await expect
    .poll(() => pointsOf(elbow), { timeout: 10_000 })
    .toEqual([
      { x: 0, y: 0 },
      { x: 220, y: 0 },
      { x: 220, y: 200 },
      { x: 300, y: 200 },
    ]);

  const words = async () => (await kept(straight))?.object.label;
  await page.mouse.dblclick(...at(150, 400));
  await expect(canvas.words).toBeFocused();
  await page.keyboard.type("oui");
  await page.keyboard.press("Escape");
  await expect.poll(words, { timeout: 10_000 }).toEqual({ text: "oui" });
  // They slide along it, and its line opens where they stand.
  const [x, y] = at(75, 400);
  const above = () => canvas.inkIn({ x: x - 15, y: y - 12, w: 30, h: 9 });
  expect(await above()).toBe(0);
  await drag(page, at(150, 400), at(75, 400));
  await expect.poll(async () => (await words())?.at ?? 0.5, { timeout: 10_000 }).toBeLessThan(0.3);
  await page.mouse.click(...at(150, 300));
  await expect.poll(above).toBeGreaterThan(10);

  await page.mouse.click(...at(225, 400));
  await drag(page, at(150, 400), at(150, 460));
  await expect
    .poll(() => pointsOf(straight), { timeout: 10_000 })
    .toEqual([
      { x: 0, y: 0 },
      { x: 150, y: 60 },
      { x: 300, y: 0 },
    ]);
});

test("with no pointer, Tab goes from one thing to the next, and the keys resize, turn and write", async ({
  page,
  account,
}) => {
  const [first, second, last] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const box = { object: { kind: "shape", shape: "rectangle" }, w: 160, h: 100 };
  // Made in another order than they are read in.
  const { canvas, kept } = await openWith(page, account, [
    { ...box, id: last, x: 0, y: 300 },
    { ...box, id: second, x: 300, y: 0 },
    { ...box, id: first, x: 0, y: 0 },
  ]);
  const sizeOf = async (id: string) => {
    const one = await kept(id);
    return one && [one.x, one.y, one.w, one.h, one.object.angle ?? 0];
  };
  const board = page.locator("[data-board-canvas]");
  await board.focus();

  await page.keyboard.press("Tab");
  await page.keyboard.press("ControlOrMeta+Shift+ArrowRight");
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await expect.poll(() => sizeOf(first), { timeout: 10_000 }).toEqual([0, 0, 170, 101, 0]);
  await page.keyboard.press("Tab");
  await page.keyboard.press(">");
  await expect.poll(() => sizeOf(second), { timeout: 10_000 }).toEqual([300, 0, 160, 100, 15]);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(canvas.words).toBeFocused();
  await page.keyboard.type("Fin");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await kept(last))?.object.text, { timeout: 10_000 }).toBe("Fin");

  // Back by the way it came, then past the last: the board never keeps who came by the keyboard.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => sizeOf(second), { timeout: 10_000 }).toEqual([300, 1, 160, 100, 15]);
  await page.keyboard.press("Tab");
  await expect(board).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(board).not.toBeFocused();
});
