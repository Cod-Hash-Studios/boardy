import type { Page } from "@playwright/test";
import type { BoardCanvas } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { apiWrite, newBoard, t, writeScreen } from "./helpers";

async function placeOf(id: string): Promise<{ x: number; y: number } | undefined> {
  const [row] = await sql()<{ x: number; y: number }[]>`
    select x, y from board_node where id = ${id}
    union all select x, y from screen where id = ${id}
  `;
  return row;
}

/** The camera the board settled on and keeps (`board-view`), and where its canvas stands in the window. */
async function view(page: Page) {
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("board-view")?.includes("zoom") ?? false))
    .toBe(true);
  return page.evaluate(() => {
    const box = document.querySelector<HTMLElement>("[data-board-canvas]")?.getBoundingClientRect();
    const kept = JSON.parse(localStorage.getItem("board-view") ?? "{}") as {
      state?: { cameras?: Record<string, { x: number; y: number; zoom: number }> };
    };
    const camera = Object.values(kept.state?.cameras ?? {})[0];
    if (!box || !camera) throw new Error("no view");
    return { left: box.left, top: box.top, ...camera };
  });
}

const STEPS = 12;

/**
 * A drag as a busy machine delivers it: each pointer move in a frame of its own but the last two,
 * which arrive before the next frame. Dispatched from the page, so the frames they fall in are the
 * test's to choose rather than the machine's load's.
 */
async function dragWithTwoMovesInAFrame(
  canvas: BoardCanvas,
  from: { x: number; y: number },
  dx: number,
): Promise<void> {
  await canvas.surface.evaluate(
    async (surface, { from, dx, steps }) => {
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
      const send = (type: string, x: number, buttons: number) =>
        surface.dispatchEvent(
          new PointerEvent(type, {
            clientX: x,
            clientY: from.y,
            button: 0,
            buttons,
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      send("pointermove", from.x, 0);
      await frame();
      send("pointerdown", from.x, 1);
      await frame();
      for (let i = 1; i <= steps; i++) {
        send("pointermove", from.x + (dx * i) / steps, 1);
        if (i < steps - 1) await frame();
      }
      await frame();
      await frame();
      send("pointerup", from.x + dx, 0);
    },
    { from, dx, steps: STEPS },
  );
}

/**
 * Each kind the board drags, where it stands on the page, and the page point it is grabbed by: a
 * zone and a section by their left edge, a section in a zone of its own, a shape by its outline.
 */
const KINDS = [
  { kind: "screen", place: { x: 0, y: 400, w: 150, h: 100 }, grab: { x: 75, y: 450 } },
  { kind: "zone", place: { x: 0, y: 0, w: 400, h: 300 }, grab: { x: 0, y: 150 } },
  { kind: "section", place: { x: 50, y: 50, w: 300, h: 200 }, grab: { x: 50, y: 150 } },
  { kind: "shape", place: { x: 600, y: 0, w: 200, h: 150 }, grab: { x: 600, y: 75 } },
] as const;

for (const { kind, place, grab } of KINDS) {
  test(`a ${kind} dragged lands where it is let go, its last two moves in one frame`, async ({
    page,
    account,
    canvas,
  }) => {
    test.setTimeout(90_000);
    const organizationId = account.organization?.id ?? "";
    const { project, board } = await newBoard(page, organizationId);
    let id: string = crypto.randomUUID();
    if (kind === "screen")
      id = await writeScreen(
        page,
        organizationId,
        { projectId: project.id, boardId: board.id, pageId: board.page.id },
        place,
      );
    else {
      const zone = crypto.randomUUID();
      const changes = {
        zone: [{ op: "create", id, kind: "zone", name: "Parcours", ...place }],
        section: [
          { op: "create", id: zone, kind: "zone", name: "Parcours", x: 0, y: 0, w: 600, h: 400 },
          { op: "create", id, kind: "section", parentId: zone, name: "Accueil", ...place },
        ],
        shape: [
          {
            op: "create",
            id,
            kind: "object",
            object: { kind: "shape", shape: "rectangle" },
            ...place,
          },
        ],
      }[kind];
      await apiWrite(page, organizationId, `/api/v1/pages/${board.page.id}/changes`, { changes });
    }

    await canvas.open(board.id);
    await page.getByRole("button", { name: t("fr", "boards.board.tools.select") }).click();
    const camera = await view(page);
    const before = await placeOf(id);
    if (!before) throw new Error(`no ${kind}`);
    const dx = 120;
    await dragWithTwoMovesInAFrame(
      canvas,
      {
        x: camera.left + (grab.x + camera.x) * camera.zoom,
        y: camera.top + (grab.y + camera.y) * camera.zoom,
      },
      dx,
    );

    // The pointer went dx on screen, so dx / zoom on the page, to within half a pixel on screen;
    // a move lost leaves it a whole step, dx / 12 on screen, short.
    await expect.poll(async () => (await placeOf(id))?.x, { timeout: 10_000 }).not.toBe(before.x);
    const after = await placeOf(id);
    expect(after?.y).toBe(before.y);
    expect(Math.abs((after?.x ?? 0) - before.x - dx / camera.zoom)).toBeLessThan(0.5 / camera.zoom);
  });
}
