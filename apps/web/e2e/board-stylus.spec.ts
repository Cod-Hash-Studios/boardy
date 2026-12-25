import { BoardCanvas, viewOf } from "./board-canvas";
import { expect, test } from "./fixtures";
import { t } from "./helpers";
import { seedScreens } from "./seed-screens";

type At = readonly [x: number, y: number];

// A tablet, laid flat.
test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true });

test("BRD-65: a stylus draws as hard as it presses, the hand beside it does nothing, and two fingers move the view", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { boardId, pageId } = await seedScreens(page, organizationId);
  await new BoardCanvas(page).open(boardId);
  // Upright, the page's tab keeps its room beside the bar.
  const tab = page.locator(`[data-page-id="${pageId}"]`);
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(tab).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(tab).toBeInViewport({ ratio: 1 });
  const cdp = await page.context().newCDPSession(page);
  const pen = (type: "mousePressed" | "mouseMoved" | "mouseReleased", [x, y]: At, force = 0) =>
    cdp.send("Input.dispatchMouseEvent", {
      ...{ type, x, y, force, pointerType: "pen", button: "left", clickCount: 1 },
      buttons: type === "mouseReleased" ? 0 : 1,
    });
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...at: At[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at.map(([x, y], id) => ({ x, y, id })),
    });
  const linesOf = async () => {
    const answer = await page.request.get(`/api/v1/pages/${pageId}`, {
      headers: { "x-organization-id": organizationId },
    });
    const { nodes } = (await answer.json()).data as {
      nodes: { object: { kind: string; points: unknown[]; pressures?: number[] } | null }[];
    };
    return nodes.flatMap(({ object }) => (object?.kind === "draw" ? [object] : []));
  };

  await page.getByRole("button", { name: t("fr", "boards.board.tools.pencil") }).tap();
  // Across the screens and between them, harder and harder, a palm laid on the way.
  const y = 420;
  await pen("mousePressed", [300, y], 0.1);
  for (let step = 1; step <= 60; step += 1) {
    if (step === 20) await touch("touchStart", [700, 700]);
    if (step === 30) await touch("touchMove", [720, 690]);
    if (step === 50) await touch("touchEnd");
    await pen("mouseMoved", [300 + step * 8, y + Math.sin(step / 6) * 40], 0.1 + step * 0.015);
  }
  await pen("mouseReleased", [780, y + Math.sin(10) * 40]);
  await expect.poll(async () => (await linesOf()).length).toBe(1);
  const [line] = await linesOf();
  const pressures = line?.pressures ?? [];
  expect(pressures).toHaveLength(line?.points.length ?? 0);
  expect(pressures[0]).toBeCloseTo(0.1, 1);
  expect(pressures.at(-1)).toBe(1);
  expect(pressures.every((one, at) => one >= (pressures[at - 1] ?? 0))).toBe(true);

  // The stylus lifted, its hand still rests on the board, then two fingers look.
  await touch("touchStart", [600, 600]);
  await touch("touchMove", [680, 640]);
  await touch("touchEnd");
  const before = await viewOf(page);
  await touch("touchStart", [500, 300]);
  await touch("touchStart", [500, 300], [700, 300]);
  for (let step = 1; step <= 5; step += 1)
    await touch("touchMove", [500, 300 + step * 20], [700, 300 + step * 20]);
  await touch("touchEnd", [500, 400]);
  await touch("touchEnd");
  await expect
    .poll(async () => {
      const { y, zoom } = await viewOf(page);
      return Math.round((y - before.y) * zoom);
    })
    .toBe(100);
  // Writes go in their order: with the next line kept, one the hand had drawn would be too.
  await pen("mousePressed", [300, 700], 0.6);
  await pen("mouseMoved", [420, 720], 0.6);
  await pen("mouseReleased", [420, 720]);
  await expect
    .poll(async () => (await linesOf()).map(({ pressures }) => pressures?.at(-1)).sort())
    .toEqual([0.6, 1]);
});
