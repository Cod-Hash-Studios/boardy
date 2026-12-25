import { BoardCanvas, viewOf } from "./board-canvas";
import { expect, test } from "./fixtures";
import { seedScreens } from "./seed-screens";

/** A page the grey a screen waits in is never taken for. */
const DARK = `<div style="position:fixed;inset:0;background:#101010"></div>`;

test("BRD-68: a board first opened from afar is read from one picture of its screens, and from no image of theirs", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  // Far apart: the whole page in view, each is a few dozen pixels wide.
  const places = [4000, 8000, 12_000];
  const ids = await Promise.all(
    places.map(async (x) => (await seeded.write(`p${x}.html`, `P${x}`, x, undefined, DARK)).id),
  );

  // Drawn by the worker, then laid in the page's picture as its window ends.
  const laid = async () => {
    const answer = await page.request.get(`/api/v1/pages/${seeded.pageId}`, {
      headers: { "x-organization-id": account.organization?.id ?? "" },
    });
    const screens: { id: string; far: object | null }[] = (await answer.json()).data.screens;
    return ids.filter((id) => screens.some((screen) => screen.id === id && screen.far)).length;
  };
  await expect.poll(laid, { timeout: 90_000, intervals: [1000] }).toBe(ids.length);

  const read: string[] = [];
  page.on("request", (request) => read.push(new URL(request.url()).pathname));
  const canvas = new BoardCanvas(page);
  await canvas.open(seeded.boardId);
  const view = await viewOf(page);
  for (const x of places) {
    const w = Math.floor(390 * view.zoom);
    const h = Math.floor(844 * view.zoom);
    const at = { x: view.left + (view.x + x) * view.zoom, y: view.top + view.y * view.zoom, w, h };
    await expect.poll(() => canvas.inkIn(at), { timeout: 20_000 }).toBeGreaterThan(w * h * 0.8);
  }
  expect(read.filter((path) => path.includes("/sheets/"))).toHaveLength(1);
  // Read ahead for closer views, a screen's sharp images may follow; what it is seen by from afar does not.
  expect(read.filter((path) => path.includes("/thumb."))).toEqual([]);
});
