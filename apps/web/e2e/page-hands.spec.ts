import type { Locator, Page } from "@playwright/test";
import { viewOf } from "./board-canvas";
import { expect, test } from "./fixtures";
import { put, seedScreens } from "./seed-screens";

/** The screens in a process of their own, as in a person's browser: what the hand does reaches one apart. */
test.use({ launchOptions: { args: ["--site-per-process"] } });

/** A title across the page, which its scripts keep busy: it hears the board a while after it is told. */
const BUSY = `<!doctype html><html>
  <body style="margin:0;height:100vh"><h1 style="margin:0;height:200px">Accueil</h1><script>
    const hold = (from) => { while (performance.now() - from < 200); requestAnimationFrame(hold); };
    if (parent !== window) addEventListener("load", () => requestAnimationFrame(hold));
  </script></body></html>`;

const painted = (page: Page) =>
  page.locator('[data-board-layer="live"] iframe[title="Accueil"][data-painted]');

async function boxOf(locator: Locator) {
  await expect(locator).toBeVisible({ timeout: 30_000 });
  const box = await locator.boundingBox();
  if (!box) throw new Error("Nothing on the display");
  return box;
}

test("BRD-50: a press made before a busy page heard that the pointer is in it selects what it lands on", async ({
  page,
  account,
  canvas,
}) => {
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
    html: BUSY,
    title: "Accueil",
  });
  await canvas.open(seeded.boardId);
  const { x, y, width } = await boxOf(painted(page));
  await page.mouse.move(x + width / 2, y + 40);
  await expect(page.locator(`[data-screen="${seeded.home}"]`)).toHaveCSS("pointer-events", "auto");
  // The browser gives the page a press once it has drawn the board that hands it over.
  await page.evaluate(async () => {
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
  });
  await page.mouse.down();
  await page.mouse.up();
  const selection = page.locator('[data-board-layer="marks"] [data-boardy="selection"]');
  await expect(selection).toBeVisible();
  // The title, not the page around it.
  expect((await selection.boundingBox())?.height).toBeCloseTo((200 * width) / 390, 0);
});

test("BRD-50: a screen selected under the pointer shows its page as it was, nothing over it", async ({
  page,
  account,
  canvas,
}) => {
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
    html: `<!doctype html><html><body style="margin:0;height:100vh;background:#5b3df5"></body></html>`,
    title: "Accueil",
  });
  await canvas.open(seeded.boardId);
  const { x, y, width, height } = await boxOf(painted(page));
  const middle = { x: x + width / 2, y: y + height / 2 };
  const seen = () =>
    page.screenshot({ clip: { x: x + width / 4, y: y + height / 4, width: 20, height: 20 } });
  const hover = async () => {
    await page.mouse.move(middle.x, middle.y);
    const box = page.locator(`[data-screen="${seeded.home}"]`);
    await expect(box).toHaveCSS("pointer-events", "auto");
  };
  await hover();
  const before = await seen();
  // By its name: a press on its page selects what it lands on there.
  await page.mouse.click(x + 12, y - 8);
  await hover();
  // What keeps the presses on its handles the board's.
  await expect(page.locator('[data-board-layer="over-pages"] rect')).toHaveCount(1);
  expect((await seen()).equals(before)).toBe(true);
});

test("BRD-50: two fingers that scroll from over a live page move the board as far as from its ground", async ({
  page,
  account,
  canvas,
}) => {
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const { x, y, width, height } = await boxOf(painted(page));
  const cdp = await page.context().newCDPSession(page);
  /** How far one gesture moves the view, the pointer moved there first or resting there already. */
  const scrolled = async (from: { x: number; y: number }, yDistance: number, isThere = false) => {
    if (!isThere) {
      await page.mouse.move(from.x + 4, from.y);
      await page.mouse.move(from.x, from.y);
    }
    const { y: was } = await viewOf(page);
    const gesture = { ...from, yDistance, speed: 800, gestureSourceType: "mouse" } as const;
    await cdp.send("Input.synthesizeScrollGesture", gesture);
    // The view is kept as it comes to rest.
    let now = was;
    const isStill = async () => {
      const before = now;
      now = (await viewOf(page)).y;
      return now !== was && now === before;
    };
    // Far enough apart that a slow frame is not taken for its rest.
    await expect.poll(isStill, { intervals: [500] }).toBe(true);
    return Math.abs(now - was);
  };
  const middle = Math.round(y + height / 2);
  const ground = await scrolled({ x: Math.round(x - 40), y: middle }, -600);
  expect(ground).toBeGreaterThan(844);
  await scrolled({ x: Math.round(x - 40), y: middle }, 600);
  const over = await scrolled({ x: Math.round(x + width / 2), y: middle }, -600);
  expect(Math.abs(over - ground), `${over} over it, ${ground} beside it`).toBeLessThan(2);
  await scrolled({ x: Math.round(x - 40), y: middle }, 600);
  // At rest halfway, the pointer on the page still, 20 pixels from its edge.
  const near = Math.round((-600 * (height / 2 - 20)) / ((ground * width) / 390));
  const begun = await scrolled({ x: Math.round(x + width / 2), y: middle }, near);
  const ended = await scrolled({ x: Math.round(x + width / 2), y: middle }, -600 - near, true);
  expect(Math.abs(begun + ended - ground)).toBeLessThan(4);
  // The hand moves on: the page is seen in its place again.
  await scrolled({ x: Math.round(x - 40), y: middle }, 600);
  await expect(painted(page)).toHaveAttribute("inert");
  expect((await boxOf(painted(page))).y).toBeCloseTo(y, 0);
});
