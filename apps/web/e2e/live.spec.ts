import type { BrowserContext, Page } from "@playwright/test";
import { TOAST_TIMEOUT_MS } from "../src/components/ui/toast-queue";
import { BoardCanvas } from "./board-canvas";
import { sql } from "./db";
import { type Account, type AccountOptions, expect, test } from "./fixtures";
import { apiWrite, newBoard, pressHistory, t, writeScreen } from "./helpers";
import { folderOf, html, joinBoard, put } from "./seed-screens";

/**
 * BRD-07, BRD-08 with two people on one board, each in a browser of their own: the other's avatar
 * and cursor, a drag seen as it happens, and a network cut on one side, then back, with nothing
 * lost on either.
 */

interface Zone {
  id: string;
  x: number;
  y: number;
}

/** Two zones side by side: both browsers open on the same window frame them alike. */
const LEFT = { x: 0, y: 0, w: 400, h: 300 };
const RIGHT = { x: 600, y: 0, w: 400, h: 300 };
/** The canvas fits the 1000 × 300 page at 100 % in a 1280 × 720 window: page (0, 0) is here. */
const ORIGIN = { x: 140, y: 210 };
const screenOf = (at: { x: number; y: number }) => ({ x: ORIGIN.x + at.x, y: ORIGIN.y + at.y });

async function zonesOf(boardId: string): Promise<Zone[]> {
  return sql()<Zone[]>`
    select n.id, n.x, n.y from board_node n join board_page p on p.id = n.page_id
    where p.board_id = ${boardId} and n.kind = 'zone' and n.archived_at is null
    order by n.x
  `;
}

/** A zone's title pill, painted above its top-left corner in its tint. */
const pill = (zone: { x: number; y: number }) => {
  const at = screenOf(zone);
  return { x: at.x + 6, y: at.y - 18 };
};

/** Nathaniel's board with two zones, and Julian in a browser of his own, an editor by a share; both open on it. */
async function twoOnABoard(
  canvas: BoardCanvas,
  signUp: (options?: AccountOptions, target?: BrowserContext) => Promise<Account>,
  newContext: () => Promise<BrowserContext>,
) {
  const { page } = canvas;
  const owner = await signUp({ name: "Nathaniel" });
  const organizationId = owner.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  const [left, right] = [crypto.randomUUID(), crypto.randomUUID()];
  await apiWrite(page, organizationId, `/api/v1/pages/${board.page.id}/changes`, {
    changes: [
      { op: "create", id: left, kind: "zone", name: "Parcours", ...LEFT },
      { op: "create", id: right, kind: "zone", name: "Commande", ...RIGHT },
    ],
  });

  // Julian, in a browser of his own, comes in on a share of the board, as an editor.
  const other: BrowserContext = await newContext();
  const julianPage = await other.newPage();
  const julian = await signUp({ name: "Julian", organization: null }, other);
  await joinBoard(page, organizationId, board.id, { page: julianPage, email: julian.email });

  const julianCanvas = new BoardCanvas(julianPage);
  await canvas.open(board.id);
  await julianCanvas.open(board.id);
  return {
    board,
    left,
    right,
    julianPage,
    julianCanvas,
    organizationId,
    projectId: project.id as string,
  };
}

test("BRD-08, BRD-07: two people on a board see each other, a drag as it moves, and a cut lose nothing", async ({
  page,
  signUp,
  newContext,
  canvas,
}) => {
  test.setTimeout(120_000);
  const { board, julianPage, julianCanvas } = await twoOnABoard(canvas, signUp, newContext);
  const presence = (on: Page) =>
    on.getByRole("list", { name: t("en", "boards.board.presence.label") });

  // BRD-08: each sees the other's avatar in the bar, and their cursor on the page, named.
  await expect(presence(page).getByText("Julian")).toBeAttached({ timeout: 10_000 });
  await expect(presence(julianPage).getByText("Nathaniel")).toBeAttached();
  await julianPage.mouse.move(700, 600);
  await julianPage.mouse.move(720, 610, { steps: 4 });
  await expect(page.locator('[data-cursor="Julian"]')).toBeVisible({ timeout: 5_000 });
  // It stays while his hand rests: the view his camera settles on carries the cursor with it.
  await page.waitForTimeout(800);
  await expect(page.locator('[data-cursor="Julian"]')).toBeVisible();

  // BRD-08: what Julian selects is outlined on Nathaniel's board, in his colour, named, and let go
  // with his selection.
  const pick = screenOf({ x: LEFT.x + 1, y: LEFT.y + 150 });
  await julianPage.mouse.click(pick.x, pick.y);
  await expect(page.locator('[data-selected-by="Julian"]')).toBeVisible({ timeout: 5_000 });
  const between = screenOf({ x: 500, y: 150 });
  await julianPage.mouse.click(between.x, between.y);
  await expect(page.locator('[data-selected-by="Julian"]')).toHaveCount(0, { timeout: 5_000 });

  // Both framed the page alike: the left zone's pill sits where expected on each.
  const leftTint = "--board-level-1";
  const rightTint = "--board-level-1";
  await expect.poll(() => canvas.paintedAs(pill(LEFT), leftTint)).toBeLessThan(8);
  await expect.poll(() => julianCanvas.paintedAs(pill(LEFT), leftTint)).toBeLessThan(8);

  // BRD-08: Julian drags the left zone and holds it: Nathaniel sees it moved while nothing is saved.
  const grab = screenOf({ x: LEFT.x + 1, y: LEFT.y + 150 });
  await julianPage.mouse.move(grab.x, grab.y);
  await julianPage.mouse.down();
  await julianPage.mouse.move(grab.x, grab.y + 160, { steps: 16 });
  const moved = { x: LEFT.x, y: LEFT.y + 160 };
  const started = Date.now();
  await expect
    .poll(() => canvas.paintedAs(pill(moved), leftTint), { timeout: 5_000 })
    .toBeLessThan(8);
  const seenAfterMs = Date.now() - started;
  expect((await zonesOf(board.id))[0]?.y).toBe(0);
  await julianPage.mouse.up();
  await expect.poll(async () => (await zonesOf(board.id))[0]?.y, { timeout: 10_000 }).toBe(160);
  await expect.poll(() => canvas.paintedAs(pill(moved), leftTint)).toBeLessThan(8);
  test.info().annotations.push({ type: "remote drag seen", description: `${seenAfterMs} ms` });

  // A cut on Nathaniel's side: he moves the right zone offline, Julian moves the left one back.
  await page.context().setOffline(true);
  const grabRight = screenOf({ x: RIGHT.x + 1, y: RIGHT.y + 150 });
  await page.mouse.move(grabRight.x, grabRight.y);
  await page.mouse.down();
  await page.mouse.move(grabRight.x, grabRight.y + 160, { steps: 12 });
  await page.mouse.up();
  // Kept on his screen, unsaved, and said so: the page's batch waits for the network.
  await expect(page.getByText(t("en", "boards.board.save.offline"))).toBeVisible();
  // Selected, its edge would resize it: moved by its name.
  const back = pill(moved);
  await julianPage.mouse.move(back.x, back.y);
  await julianPage.mouse.down();
  await julianPage.mouse.move(back.x, back.y - 160, { steps: 12 });
  await julianPage.mouse.up();
  await expect.poll(async () => (await zonesOf(board.id))[0]?.y, { timeout: 10_000 }).toBe(0);

  // Back online: his change is sent, he catches up with Julian's, each sees the other's.
  await page.context().setOffline(false);
  await expect
    .poll(async () => (await zonesOf(board.id)).map((zone) => zone.y), { timeout: 15_000 })
    .toEqual([0, 160]);
  await expect
    .poll(() => canvas.paintedAs(pill(LEFT), leftTint), { timeout: 15_000 })
    .toBeLessThan(8);
  await expect
    .poll(() => julianCanvas.paintedAs(pill({ x: RIGHT.x, y: RIGHT.y + 160 }), rightTint), {
      timeout: 15_000,
    })
    .toBeLessThan(8);
  await expect(page.getByText(/^Saved at /)).toBeVisible();
});

test("BRD-07: a screen written on a board is read by the tab that shows it, and has a tab on another board read nothing again", async ({
  page,
  account,
}) => {
  const organizationId = account.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  const other = await apiWrite(page, organizationId, `/api/v1/projects/${project.id}/boards`, {
    name: "Site",
  });
  /** What the tab asks the API from now on, its opening over and its stream's `ready` read. */
  const opened = async (tab: Page, id: string) => {
    const reads: string[] = [];
    tab.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() === "GET" && pathname.startsWith("/api/")) reads.push(pathname);
    });
    const stream = tab.waitForResponse("**/api/v1/realtime");
    await tab.goto(`/boards/${id}`);
    await stream;
    await expect
      .poll(async () => {
        reads.length = 0;
        await tab.waitForTimeout(1500);
        return reads;
      })
      .toEqual([]);
    return reads;
  };
  const here = await opened(page, board.id);
  const elsewhere = await opened(await page.context().newPage(), other.id);
  const place = { x: 0, y: 0, w: 390, h: 844 };
  const written = (on: { id: string; page: { id: string } }) =>
    writeScreen(
      page,
      organizationId,
      { projectId: project.id, boardId: on.id, pageId: on.page.id },
      place,
    );

  await written(board);
  await expect.poll(() => here).toContain(`/api/v1/boards/${board.id}`);
  // The other tab's stream carried the change as soon: its read would have left by now.
  await page.waitForTimeout(500);
  expect(elsewhere).toEqual([]);
  await written(other);
  await expect.poll(() => elsewhere).toContain(`/api/v1/boards/${other.id}`);
});

test("BRD-08: what another drags and puts back is moved from where it is, though it was taken where they had it", async ({
  page,
  signUp,
  newContext,
  canvas,
}) => {
  test.setTimeout(90_000);
  const { board, julianPage } = await twoOnABoard(canvas, signUp, newContext);
  const tint = "--board-level-1";
  const grab = pill(LEFT);
  await julianPage.mouse.move(grab.x, grab.y);
  await julianPage.mouse.down();
  await julianPage.mouse.move(grab.x, grab.y + 160, { steps: 16 });
  const held = pill({ x: LEFT.x, y: LEFT.y + 160 });
  await expect.poll(() => canvas.paintedAs(held, tint), { timeout: 5_000 }).toBeLessThan(8);
  await page.mouse.click(held.x, held.y);
  await expect(julianPage.locator('[data-selected-by="Nathaniel"]')).toBeVisible();
  await julianPage.keyboard.press("Escape");
  await expect.poll(() => canvas.paintedAs(grab, tint), { timeout: 10_000 }).toBeLessThan(8);
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await zonesOf(board.id)).map(({ x, y }) => [x, y]), { timeout: 10_000 })
    .toEqual([
      [LEFT.x + 1, LEFT.y],
      [RIGHT.x, RIGHT.y],
    ]);
});

test("BRD-44: choosing someone's avatar shows their view as it moves, named in a pill, until Escape gives the view back", async ({
  page,
  signUp,
  newContext,
  canvas,
}) => {
  test.setTimeout(120_000);
  const { julianPage } = await twoOnABoard(canvas, signUp, newContext);
  const said = (key: string) => t("en", `boards.board.follow.${key}`).replace("{name}", "Julian");
  // The zoom the bar shows, the one figure of a view both pages write.
  const zoomOf = (on: Page) => on.locator("[data-board-zoom]").innerText();
  await page.getByRole("button", { name: said("start") }).click();
  const pill = page.getByRole("status").filter({ hasText: said("following") });
  await expect(pill).toBeVisible();
  // Julian zooms in on a point of his view: Nathaniel's, the same window, takes the same zoom.
  const before = await zoomOf(julianPage);
  await julianPage.mouse.move(600, 400);
  await julianPage.keyboard.down("Control");
  for (let notch = 0; notch < 5; notch += 1) await julianPage.mouse.wheel(0, -80);
  await julianPage.keyboard.up("Control");
  // His bar writes the zoom his view settled on, once it has.
  await expect.poll(() => zoomOf(julianPage)).not.toBe(before);
  const his = await zoomOf(julianPage);
  await expect.poll(() => zoomOf(page), { timeout: 10_000 }).toBe(his);
  // Escape gives the view back: what he does next moves nothing here.
  await page.keyboard.press("Escape");
  await expect(pill).toHaveCount(0);
  await expect(page.getByRole("button", { name: said("start") })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await julianPage.keyboard.down("Control");
  for (let notch = 0; notch < 5; notch += 1) await julianPage.mouse.wheel(0, 80);
  await julianPage.keyboard.up("Control");
  await expect.poll(() => zoomOf(julianPage)).not.toBe(his);
  expect(await zoomOf(page)).toBe(his);
});

test("BRD-23: what another moved since my move is left where they put it, and I am told", async ({
  page,
  signUp,
  newContext,
  canvas,
}) => {
  test.setTimeout(120_000);
  const { board, julianPage, julianCanvas } = await twoOnABoard(canvas, signUp, newContext);
  const leftTint = "--board-level-1";
  await expect.poll(() => canvas.paintedAs(pill(LEFT), leftTint)).toBeLessThan(8);

  // Nathaniel moves the left zone down; Julian, once he sees it there, moves it further.
  const grab = screenOf({ x: LEFT.x + 1, y: LEFT.y + 150 });
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x, grab.y + 160, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await zonesOf(board.id))[0]?.y, { timeout: 10_000 }).toBe(160);
  await expect
    .poll(() => julianCanvas.paintedAs(pill({ x: LEFT.x, y: LEFT.y + 160 }), leftTint), {
      timeout: 10_000,
    })
    .toBeLessThan(8);
  const his = screenOf({ x: LEFT.x + 1, y: LEFT.y + 160 + 150 });
  await julianPage.mouse.move(his.x, his.y);
  await julianPage.mouse.down();
  await julianPage.mouse.move(his.x + 100, his.y, { steps: 12 });
  await julianPage.mouse.up();
  await expect.poll(async () => (await zonesOf(board.id))[0]?.x, { timeout: 10_000 }).toBe(100);
  // Heard on Nathaniel's side before he presses.
  await expect
    .poll(() => canvas.paintedAs(pill({ x: LEFT.x + 100, y: LEFT.y + 160 }), leftTint), {
      timeout: 10_000,
    })
    .toBeLessThan(8);

  await pressHistory(page, "undo");
  // Said in the removal's toast: what was left, by its name, never who changed it.
  await expect(
    page
      .locator("[data-slot=toast]")
      .getByText(/^Undo skipped: “Parcours” changed since your gesture\.$/),
  ).toBeVisible({ timeout: 5_000 });
  // His next move is written, and whatever the undo had sent would have been before it.
  const next = screenOf({ x: RIGHT.x + 1, y: RIGHT.y + 150 });
  await page.mouse.move(next.x, next.y);
  await page.mouse.down();
  await page.mouse.move(next.x, next.y + 160, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(async () => (await zonesOf(board.id)).map(({ x, y }) => [x, y]), { timeout: 10_000 })
    .toEqual([
      [100, 160],
      [600, 160],
    ]);
});

/** A screen written by the owner's agent, through a folder link: a person writes none. */
async function screensIn(
  page: Page,
  organizationId: string,
  board: { id: string; page: { id: string } },
  projectId: string,
  places: { path: string; title: string; parentId: string; x: number; y: number }[],
) {
  const agent = await folderOf(page, organizationId, projectId);
  const ids: string[] = [];
  for (const one of places) {
    const made = await put(agent, `/api/v1/boards/${board.id}/screens/${one.path}`, {
      html: `<!doctype html><html><body style="margin:0"><div style="height:100px;background:#e8e2d6">${one.title}</div></body></html>`,
      title: one.title,
      pageId: board.page.id,
      parentId: one.parentId,
      x: one.x,
      y: one.y,
      w: 150,
      h: 100,
    });
    ids.push(made.id);
  }
  return ids;
}

async function placeOf(id: string) {
  const [row] = await sql()<{ x: number; y: number }[]>`select x, y from screen where id = ${id}`;
  return row ? [row.x, row.y] : null;
}

const screenBox = (on: Page, id: string) =>
  on.locator(`[data-board-layer="live"] [data-screen="${id}"]`);

/**
 * A screen of 150 × 100 at a page place, dragged by `(dx, dy)` with the select tool, from its
 * centre, until the page draws it there.
 */
async function dragScreen(
  on: Page,
  id: string,
  at: { x: number; y: number },
  dx: number,
  dy: number,
) {
  const from = screenOf({ x: at.x + 75, y: at.y + 50 });
  // Under the pointer first: a page just opened is still being framed, and a press would miss it.
  await expect
    .poll(async () => {
      const box = await screenBox(on, id).boundingBox();
      return (
        !!box &&
        Math.abs(from.x - box.x - box.width / 2) < box.width / 2 &&
        Math.abs(from.y - box.y - box.height / 2) < box.height / 2
      );
    })
    .toBe(true);
  const before = await screenBox(on, id).boundingBox();
  await on.mouse.move(from.x, from.y);
  await on.mouse.down();
  await on.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
  await on.mouse.up();
  await expect
    .poll(async () => {
      const box = await screenBox(on, id).boundingBox();
      return box && before ? Math.abs(box.x - before.x) + Math.abs(box.y - before.y) : 0;
    })
    // At the fit's zoom, a little under the pointer's travel.
    .toBeGreaterThan((Math.abs(dx) + Math.abs(dy)) / 2);
  // Nothing stays selected: the next press starts a drag of its own.
  await on.keyboard.press("Escape");
}

const SET_ASIDE = "Your change to “Accueil” was set aside: someone else touched it meanwhile.";

test("BRD-29, BRD-30: back from a cut, my move of a screen another moved meanwhile is set aside, and I am told", async ({
  page,
  signUp,
  newContext,
  canvas,
}) => {
  test.setTimeout(150_000);
  const { board, left, right, julianPage, organizationId, projectId } = await twoOnABoard(
    canvas,
    signUp,
    newContext,
  );
  const [home, cart] = await screensIn(page, organizationId, board, projectId, [
    { path: "accueil.html", title: "Accueil", parentId: left, x: 50, y: 100 },
    { path: "panier.html", title: "Panier", parentId: right, x: 650, y: 100 },
  ]);
  // Julian's clock, fast-forwarded past a toast's time below rather than waited.
  await julianPage.clock.install();
  for (const one of [page, julianPage]) {
    await one.reload();
    await expect(screenBox(one, cart ?? "")).toBeVisible({ timeout: 20_000 });
    await one.getByRole("button", { name: t("en", "boards.board.tools.select") }).click();
  }

  // Julian goes offline, moves « Accueil » right and, inside the right zone, « Panier » down.
  await julianPage.context().setOffline(true);
  await dragScreen(julianPage, home ?? "", { x: 50, y: 100 }, 100, 0);
  await dragScreen(julianPage, cart ?? "", { x: 650, y: 100 }, 0, 50);
  // Meanwhile Nathaniel moves « Accueil » down, saved.
  await dragScreen(page, home ?? "", { x: 50, y: 100 }, 0, 80);
  await expect.poll(() => placeOf(home ?? ""), { timeout: 10_000 }).toEqual([50, 180]);

  // Back online: « Panier » is saved, « Accueil » stays where Nathaniel put it, and Julian is told.
  await julianPage.context().setOffline(false);
  await expect.poll(() => placeOf(cart ?? ""), { timeout: 15_000 }).toEqual([650, 150]);
  await expect(julianPage.getByText(SET_ASIDE)).toBeVisible({ timeout: 15_000 });
  expect(await placeOf(home ?? "")).toEqual([50, 180]);
  // His page is read again and drawn as it is: « Accueil » where Nathaniel left it, at rest. It
  // glides there: a drag started on its way measured its travel from a place it was leaving.
  await expect
    .poll(
      async () => {
        const box = await screenBox(julianPage, home ?? "").boundingBox();
        return box ? [Math.round(box.x - ORIGIN.x), Math.round(box.y - ORIGIN.y) > 150] : null;
      },
      { timeout: 10_000 },
    )
    .toEqual([50, true]);
  // It stays past a toast's time, until his next gesture.
  await julianPage.clock.fastForward(TOAST_TIMEOUT_MS + 1_000);
  await expect(julianPage.getByText(SET_ASIDE)).toBeVisible();

  // BRD-30: now that he has seen it, his move of « Accueil » is saved.
  await dragScreen(julianPage, home ?? "", { x: 50, y: 180 }, 100, 0);
  await expect.poll(() => placeOf(home ?? ""), { timeout: 10_000 }).toEqual([150, 180]);
  await expect(julianPage.getByText(SET_ASIDE)).toBeHidden();
});

test("an undo sent after a cut over another's move: set aside, the sentence", async ({
  page,
  signUp,
  newContext,
  canvas,
}) => {
  test.setTimeout(120_000);
  const { board, julianPage, julianCanvas } = await twoOnABoard(canvas, signUp, newContext);
  const leftTint = "--board-level-1";
  await expect.poll(() => canvas.paintedAs(pill(LEFT), leftTint)).toBeLessThan(8);
  // Julian's page reads it where Nathaniel is about to put it.
  const read = julianPage.waitForResponse(
    async (answer) =>
      answer.url().includes(`/api/v1/boards/${board.id}`) &&
      (await answer.text()).includes('"y":160'),
  );
  // Nathaniel moves the left zone down, saved; then, offline, presses ⌘Z.
  const grab = screenOf({ x: LEFT.x + 1, y: LEFT.y + 150 });
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x, grab.y + 160, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await zonesOf(board.id))[0]?.y, { timeout: 10_000 }).toBe(160);
  await page.context().setOffline(true);
  // The undo waits for the network, kept on his screen: Julian's move lands first. Drawn there before
  // it does: a page read again meanwhile would leave the zone as Julian put it (BRD-23).
  await pressHistory(page, "undo");
  await expect
    .poll(() => canvas.paintedAs(pill(LEFT), leftTint), { timeout: 10_000 })
    .toBeLessThan(8);
  // Julian, whose page holds it at 160, moves it right before Nathaniel's undo lands.
  await read;
  await expect
    .poll(() => julianCanvas.paintedAs(pill({ x: LEFT.x, y: LEFT.y + 160 }), leftTint), {
      timeout: 10_000,
    })
    .toBeLessThan(8);
  const his = screenOf({ x: LEFT.x + 1, y: LEFT.y + 160 + 150 });
  await julianPage.mouse.move(his.x, his.y);
  await julianPage.mouse.down();
  await julianPage.mouse.move(his.x + 100, his.y, { steps: 12 });
  await julianPage.mouse.up();
  await expect.poll(async () => (await zonesOf(board.id))[0]?.x, { timeout: 10_000 }).toBe(100);

  await page.context().setOffline(false);
  await expect(
    page.getByText("Your change to “Parcours” was set aside: someone else touched it meanwhile."),
  ).toBeVisible({ timeout: 15_000 });
  const [zone] = await zonesOf(board.id);
  expect([zone?.x, zone?.y]).toEqual([100, 160]);
});

test("BRD-73, PRO-24: who plays the prototype is seen on the board, a visitor too, on the screen before them, and followed there", async ({
  page,
  signUp,
  newContext,
  canvas,
}) => {
  test.setTimeout(120_000);
  const { board, julianPage, organizationId, projectId } = await twoOnABoard(
    canvas,
    signUp,
    newContext,
  );
  const agent = await folderOf(page, organizationId, projectId);
  const write = (path: string, title: string, x: number, next: string) =>
    put(agent, `/api/v1/boards/${board.id}/screens/${path}`, {
      html: html(title, next),
      title,
      pageId: board.page.id,
      x,
      y: 1000,
      w: 390,
      h: 844,
    });
  const home = await write("accueil.html", "Accueil", 0, "panier.html");
  const cart = await write("panier.html", "Panier", 6000, "accueil.html");
  await page.reload();
  await canvas.shown();
  const playing = (name: string, screen: string) =>
    page.getByRole("button", {
      name: t("en", "boards.board.follow.startPlaying", { name, screen }),
      exact: true,
    });
  const mark = (screenId: string, name: string) =>
    page.locator(`[data-played="${screenId}"] [data-played-by="${name}"]`);

  await julianPage.goto(`/boards/${board.id}/play`);
  await expect(playing("Julian", "Accueil")).toBeVisible({ timeout: 10_000 });
  await expect(mark(home.id, "Julian")).toBeAttached();

  // Followed, he takes the board to the next screen he opens, a long way from the first.
  await playing("Julian", "Accueil").click();
  await expect(mark(home.id, "Julian")).toBeInViewport();
  await julianPage.frameLocator('iframe[title="Accueil"]').locator("#next").click();
  await expect(mark(cart.id, "Julian")).toBeInViewport({ timeout: 10_000 });
  await expect(mark(home.id, "Julian")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // A visitor of the public link plays: nameless, on their own screen, gone as they leave the page.
  const link = `/api/v1/boards/${board.id}/public-link`;
  const { token } = await apiWrite(page, organizationId, link, { enabled: true }, "PUT");
  const visitor = await (await newContext()).newPage();
  await visitor.goto(`/shared/${token}/play`);
  const nameless = t("en", "boards.board.presence.visitorName");
  await expect(playing(nameless, "Accueil")).toBeVisible({ timeout: 10_000 });
  await expect(playing("Julian", "Panier")).toBeVisible();
  await visitor.goto("/login");
  await expect(playing(nameless, "Accueil")).toHaveCount(0, { timeout: 8_000 });

  await julianPage.goto("/dashboard");
  await expect(playing("Julian", "Panier")).toHaveCount(0, { timeout: 8_000 });
  await expect(page.locator("[data-played]")).toHaveCount(0);
});
