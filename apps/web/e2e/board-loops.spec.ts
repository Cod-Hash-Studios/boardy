import { readFileSync } from "node:fs";
import { BoardCanvas, viewOf } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { apiWrite, t } from "./helpers";
import { seedScreens } from "./seed-screens";

/** What the worker records of a phone's page holding `MOVING`. */
const LOOP = readFileSync(new URL("./media/loop.webm", import.meta.url));

/** A bar that goes from one side to the other and back, for ever. */
const MOVING = `<style>
  @keyframes across{from{transform:translateX(0)}to{transform:translateX(290px)}}
  .bar{position:absolute;top:420px;left:0;width:100px;height:100px;background:#e0533d;animation:across 1.5s linear infinite alternate}
</style><div class="bar"></div>`;

test("BRD-62: a screen that moves plays its loop on the board, stops while the view moves, and stays still for who asks less motion or stops them", async ({
  page,
  account,
  newContext,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  // Its first part is as high as its window: the board shows its picture close up, never its live page.
  const sized = `<div style="height:100vh"></div>${MOVING}`;
  const hero = await seeded.write("heros.html", "Héros", 1000, undefined, sized);
  const list = await seeded.write("liste.html", "Liste", 1500, undefined, MOVING);
  // Their loops, recorded beforehand: the worker's own wait until nothing is left to draw, which the
  // other journeys here put off. The API's tests hold what it records.
  const withLoops = (on: typeof page) =>
    on.route(/\/clips\/[0-9a-f-]{36}\.webm/, (route) =>
      route.fulfill({ contentType: "video/webm", body: LOOP }),
    );
  await withLoops(page);
  const looped = async () =>
    (
      await sql()`
        update screen set clip_key = image_key, clip_bytes = ${LOOP.byteLength}, clip_at = image_drawn_at
        where id in (${hero.id}, ${list.id}) and image_drawn_at is not null returning id
      `
    ).length;
  await expect.poll(looped, { timeout: 60_000, intervals: [500] }).toBe(2);

  const canvas = new BoardCanvas(page);
  await canvas.open(seeded.boardId);
  const loopOf = (id: string) => page.locator(`[data-loop="${id}"] video`);
  const timeOf = (id: string) =>
    loopOf(id).evaluate((video: HTMLVideoElement) => (video.paused ? -1 : video.currentTime));

  // Close up, the one plays its loop, its sound off; the other's live page moves by itself.
  await expect.poll(() => timeOf(hero.id), { timeout: 20_000 }).toBeGreaterThan(0.2);
  expect(await loopOf(hero.id).evaluate((video: HTMLVideoElement) => video.muted)).toBe(true);
  await expect(canvas.screenNamed("Liste")).toBeAttached();
  await expect(loopOf(list.id)).toHaveCount(0);

  // What moves is seen through the canvas, where the screen stands.
  const view = await viewOf(page);
  const at = (x: number, y: number) => ({
    x: view.left + (view.x + x) * view.zoom,
    y: view.top + (view.y + y) * view.zoom,
  });
  const middle = at(1000 + 195, 470);
  const seen = async () =>
    (await page.screenshot({ clip: { x: middle.x, y: middle.y, width: 1, height: 1 } })).toString(
      "base64",
    );
  const first = await seen();
  await expect.poll(seen, { intervals: [100] }).not.toBe(first);

  // Stopped while the view moves, where it was; it goes on once the view rests. The pointer is
  // between the two: over one, its live page would take the loop's place.
  const between = at(1000 + 445, 470);
  await page.mouse.move(between.x, between.y);
  await page.mouse.wheel(0, 40);
  await expect.poll(() => timeOf(hero.id), { intervals: [10] }).toBe(-1);
  await expect.poll(() => timeOf(hero.id)).toBeGreaterThan(0);

  // Further away the other's page gives way to its loop.
  await page.keyboard.down("Control");
  for (let i = 0; i < 12 && (await loopOf(list.id).count()) === 0; i++) {
    await page.mouse.wheel(0, 8);
    await page.waitForTimeout(500);
  }
  await page.keyboard.up("Control");
  await expect.poll(() => timeOf(list.id)).toBeGreaterThan(0.2);

  // Stopped from the menu, by the keyboard alone, for the next visit too; then they come back.
  const menu = page.getByRole("button", { name: t("en", "boards.board.menu") });
  const setting = page.getByRole("switch", { name: t("en", "boards.menu.loops") });
  const flip = async (isOn: boolean) => {
    await menu.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: t("en", "boards.menu.preferences") }).press("Enter");
    await expect(setting).toBeChecked({ checked: !isOn });
    await setting.focus();
    await page.keyboard.press("Space");
    await expect(setting).toBeChecked({ checked: isOn });
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
  };
  await flip(false);
  await expect(page.locator("[data-loop]")).toHaveCount(0);
  await page.reload();
  await flip(true);
  await expect.poll(() => timeOf(hero.id)).toBeGreaterThan(0.2);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("[data-loop]")).toHaveCount(0);

  // By its link too, from its bar.
  await apiWrite(
    page,
    organizationId,
    `/api/v1/boards/${seeded.boardId}/public-link`,
    { enabled: true },
    "PUT",
  );
  const [row] = await sql()<{ token: string }[]>`
    select public_token as token from board where id = ${seeded.boardId}
  `;
  const visitor = await (await newContext()).newPage();
  await withLoops(visitor);
  await visitor.goto(`/shared/${row?.token}`);
  const shown = visitor.locator("[data-loop]");
  await expect(shown).not.toHaveCount(0);
  await visitor.getByRole("button", { name: t("en", "boards.shared.loops.stop") }).press("Enter");
  await expect(shown).toHaveCount(0);
  await visitor.getByRole("button", { name: t("en", "boards.shared.loops.play") }).press("Enter");
  await expect(shown).not.toHaveCount(0);
});
