import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { newBoard, t, writeScreen } from "./helpers";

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

test("E9: screens that arrive out of view are offered, « Voir les nouveaux écrans » brings them in view", async ({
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

  // An agent writes a screen far from the empty part of the page in view.
  const far = { x: 6000, y: 4000, w: 390, h: 844 };
  await writeScreen(
    page,
    organizationId,
    { projectId: project.id, boardId: board.id, pageId: board.page.id },
    far,
  );
  const show = page.getByRole("button", { name: t("fr", "boards.board.arrived.show") });
  await expect(show).toBeVisible({ timeout: 20_000 });
  expect(await inView(page, far)).toBe(false);

  await show.click();
  await expect.poll(() => inView(page, far)).toBe(true);
  await expect(show).toBeHidden();
});
