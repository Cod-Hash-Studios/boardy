import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { newBoard, t, writeScreen } from "./helpers";
import { folderOf, html, put } from "./seed-screens";

/** The camera the board keeps (`board-view`) and the canvas's size: what part of the page is in view. */
async function inView(page: Page, place: { x: number; y: number; w: number; h: number }) {
  return page.evaluate((place) => {
    const box = document.querySelector<HTMLElement>("[data-board-canvas]")?.getBoundingClientRect();
    const kept = JSON.parse(localStorage.getItem("board-view") ?? "{}") as {
      state?: { cameras?: Record<string, { x: number; y: number; zoom: number }> };
    };
    const camera = Object.values(kept.state?.cameras ?? {})[0];
    if (!box || !camera) return false;
    const left = -camera.x;
    const top = -camera.y;
    return (
      place.x + place.w > left &&
      place.x < left + box.width / camera.zoom &&
      place.y + place.h > top &&
      place.y < top + box.height / camera.zoom
    );
  }, place);
}

test("E9: screens that arrive out of view are offered, “Show the new screens” brings them in view", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("board-view")?.includes("zoom") ?? false))
    .toBe(true);

  // At something on the board, the person keeps the view (BRD-74).
  // Beside what an empty page says in its middle, which would take the press.
  const ground = await canvas.surface.boundingBox();
  if (!ground) throw new Error("no board");
  await page.mouse.click(ground.x + 200, ground.y + 300);

  // An agent writes a screen far from the empty part of the page in view.
  const far = { x: 6000, y: 4000, w: 390, h: 844 };
  await writeScreen(
    page,
    organizationId,
    { projectId: project.id, boardId: board.id, pageId: board.page.id },
    far,
  );
  const show = page.getByRole("button", { name: t("en", "boards.board.arrived.show") });
  await expect(show).toBeVisible({ timeout: 20_000 });
  expect(await inView(page, far)).toBe(false);

  await show.click();
  await expect.poll(() => inView(page, far)).toBe(true);
  await expect(show).toBeHidden();
});

test("BRD-74: the view goes to what an agent writes, a gesture takes it back, and Follow gives it again", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const agent = await folderOf(page, organizationId, project.id);
  const [first, second] = [6000, 12_000].map((x) => ({ x, y: 4000, w: 390, h: 844 }));
  if (!first || !second) throw new Error("no places");
  const write = (path: string, words: string, place: object, base?: string) =>
    put(agent, `/api/v1/boards/${board.id}/screens/${path}`, {
      html: html(words),
      title: words,
      pageId: board.page.id,
      ...place,
      ...(base ? { base: createHash("sha256").update(html(base)).digest("hex") } : {}),
    });
  // Its first screen, far off: with no hand on the board, the view goes there by itself.
  await write("accueil.html", "Accueil", first);
  await expect.poll(() => inView(page, first), { timeout: 20_000 }).toBe(true);
  const show = page.getByRole("button", { name: t("en", "boards.board.arrived.show") });
  await expect(show).toBeHidden();

  // The person turns their wheel, then looks elsewhere: the next write leaves the view to them.
  await page.mouse.move(640, 400);
  await page.mouse.wheel(4000, 4000);
  await expect.poll(() => inView(page, first)).toBe(false);
  const follow = page.getByRole("button", { name: t("en", "boards.board.agentAway.follow") });
  await write("accueil.html", "Bienvenue", {}, "Accueil");
  await expect(follow).toBeVisible({ timeout: 20_000 });
  expect(await inView(page, first)).toBe(false);
  await follow.click();
  await expect.poll(() => inView(page, first)).toBe(true);
  await expect(follow).toBeHidden();

  // Followed, the agent takes the view on to the next.
  await write("panier.html", "Panier", second);
  await expect.poll(() => inView(page, second), { timeout: 20_000 }).toBe(true);
});
