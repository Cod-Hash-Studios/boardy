import type { Page } from "@playwright/test";
import { type BoardCanvas, drag, type Rect, viewOf } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { apiWrite, applyTheme, newBoard, pressHistory, t } from "./helpers";

/** The one node of `what` a board's page holds, as the database keeps it. */
async function nodeOf(boardId: string, what: Tool): Promise<(Rect & { id: string }) | undefined> {
  const [row] = await sql()<(Rect & { id: string })[]>`
    select n.id, n.x, n.y, n.w, n.h
    from board_node n join board_page p on p.id = n.page_id
    where p.board_id = ${boardId} and n.archived_at is null
      and case
        when ${what} in ('zone', 'section') then n.kind::text = ${what}
        when ${what} in ('rectangle', 'ellipse') then n.object->>'shape' = ${what}
        when ${what} = 'text' then n.object->>'kind' = 'note'
        else n.object->>'kind' = ${what}
      end
  `;
  return row;
}

const TOOLS = ["zone", "section", "rectangle", "ellipse", "arrow", "text", "image"] as const;
type Tool = (typeof TOOLS)[number];

const tool = (page: Page, name: string) =>
  page.getByRole("button", { name: t("en", `boards.board.tools.${name}`) });

/** Types a text with its tool, from a window point: the field has the keys once it is focused. */
async function write(canvas: BoardCanvas, at: [number, number], words: string): Promise<void> {
  const { page } = canvas;
  await tool(page, "text").click();
  await page.mouse.click(at[0], at[1]);
  await expect(canvas.words).toBeFocused();
  await page.keyboard.type(words);
  await page.keyboard.press("Escape");
}

/** Places `what` with the mouse, `o` the window point it starts at. */
async function place(canvas: BoardCanvas, what: Tool, o: { x: number; y: number }): Promise<void> {
  const { page } = canvas;
  switch (what) {
    case "zone":
    case "rectangle":
    case "ellipse":
      await tool(page, what).click();
      await drag(page, [o.x, o.y], [o.x + 240, o.y + 140]);
      return;
    case "section":
      // A section in a zone, drawn first: the one a zone holds.
      await tool(page, "section").click();
      await drag(page, [o.x - 40, o.y - 60], [o.x + 320, o.y + 220]);
      await tool(page, "section").click();
      await drag(page, [o.x, o.y], [o.x + 240, o.y + 140]);
      return;
    case "arrow":
      await tool(page, "arrow").click();
      await drag(page, [o.x, o.y + 70], [o.x + 240, o.y + 70]);
      return;
    case "text":
      await write(canvas, [o.x, o.y], "Bonjour");
      return;
    case "image": {
      const png = Buffer.from(
        await page.evaluate(async () => {
          const drawn = new OffscreenCanvas(240, 240);
          const pen = drawn.getContext("2d");
          if (pen) {
            pen.fillStyle = "#12d6a0";
            pen.fillRect(0, 0, 240, 240);
          }
          const blob = await drawn.convertToBlob({ type: "image/png" });
          return [...new Uint8Array(await blob.arrayBuffer())];
        }),
      );
      const chooser = page.waitForEvent("filechooser");
      await tool(page, "image").click();
      await (await chooser).setFiles({ name: "carre.png", mimeType: "image/png", buffer: png });
      return;
    }
  }
}

for (const theme of ["light", "dark"] as const) {
  for (const what of TOOLS) {
    test(`a ${what} placed with the toolbar is seen after a read, selected by one click, moved, undone and redone, in ${theme}`, async ({
      page,
      account,
      canvas,
    }) => {
      test.setTimeout(90_000);
      const organizationId = account.organization?.id ?? "";
      const { board } = await newBoard(page, organizationId);
      await applyTheme(page, theme);
      await canvas.open(board.id);
      const area = await page.locator("[data-board-canvas]").boundingBox();
      if (!area) throw new Error("no canvas box");

      await place(canvas, what, { x: area.x + 200, y: area.y + 200 });
      await expect.poll(() => nodeOf(board.id, what), { timeout: 15_000 }).toBeDefined();
      await expect(page.getByText(/^Saved at /)).toBeVisible({ timeout: 10_000 });

      // Read again from the server, nothing of this tab's drawing left: it is drawn as stored.
      await page.reload();
      await canvas.shown();
      const camera = await viewOf(page);
      const stored = await nodeOf(board.id, what);
      if (!stored) throw new Error(`no ${what}`);
      const at = (x: number, y: number): [number, number] => [
        camera.left + (x + camera.x) * camera.zoom,
        camera.top + (y + camera.y) * camera.zoom,
      ];
      const [left, top] = at(stored.x, stored.y);
      const w = stored.w * camera.zoom;
      const h = stored.h * camera.zoom;
      // Its own ink: a zone's pill and its name above it, a section's dark pill in its corner, the
      // others their outline, their letters or their picture.
      const seen: Rect =
        what === "zone"
          ? { x: left, y: top - 30, w: 120, h: 28 }
          : what === "section"
            ? { x: left + 4, y: top + 8, w: 60, h: 22 }
            : { x: left - 3, y: top - 3, w: w + 6, h: h + 6 };
      await expect
        .poll(() => canvas.inkIn(seen), { message: `the ${what} on the page` })
        .toBeGreaterThan(0);

      // One click selects it, and the selection holds.
      await tool(page, "select").click();
      const around: Rect = { x: left - 16, y: top - 40, w: w + 32, h: h + 56 };
      expect(await canvas.selectionIn(around)).toBe(0);
      const press: [number, number] =
        what === "zone"
          ? [left + 12, top - 18]
          : what === "section"
            ? [left + 14, top + 18]
            : // An arrow away from its middle, whose handle, once selected, bends it.
              what === "arrow"
              ? [left + w / 4, top + h / 2]
              : [left + w / 2, top + h / 2];
      await page.mouse.click(press[0], press[1]);
      await expect
        .poll(() => canvas.selectionIn(around), { message: `the ${what} selected` })
        .toBeGreaterThan(0);

      // Moved: a zone and a section by their ground, since the edge of what is selected resizes it,
      // the others where they were pressed.
      const ground: [number, number] = [left + w / 2, top + h / 2];
      const grab = what === "zone" || what === "section" ? ground : press;
      await drag(page, grab, [grab[0] + 120, grab[1] + 80]);
      const moved = { x: stored.x + 120 / camera.zoom, y: stored.y + 80 / camera.zoom };
      const placeOf = async () => {
        const now = await nodeOf(board.id, what);
        return now ? [Math.round(now.x), Math.round(now.y)] : null;
      };
      await expect
        .poll(placeOf, { timeout: 10_000 })
        .toEqual([Math.round(moved.x), Math.round(moved.y)]);

      await pressHistory(page, "undo");
      await expect
        .poll(placeOf, { timeout: 10_000 })
        .toEqual([Math.round(stored.x), Math.round(stored.y)]);
      await pressHistory(page, "redo");
      await expect
        .poll(placeOf, { timeout: 10_000 })
        .toEqual([Math.round(moved.x), Math.round(moved.y)]);
    });
  }
}

test("BRD-39: a diamond and a plain line are drawn with their tools, and a shape keeps the look chosen in the bar", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const o = { x: area.x + 200, y: area.y + 200 };
  const named = (name: string) =>
    page.getByRole("toolbar").getByRole("button", { name: t("en", `boards.board.tools.${name}`) });
  await named("rectangle").click();
  await drag(page, [o.x, o.y], [o.x + 200, o.y + 120]);
  await named("diamond").click();
  await drag(page, [o.x + 260, o.y], [o.x + 420, o.y + 120]);
  await named("line").click();
  await drag(page, [o.x, o.y + 200], [o.x + 300, o.y + 200]);
  await page.keyboard.press("Escape");
  const objects = async () =>
    (
      await sql()<{ object: Record<string, unknown> }[]>`
        select n.object from board_node n join board_page p on p.id = n.page_id
        where p.board_id = ${board.id} and n.kind = 'object'
      `
    )
      .map(({ object }) => `${object.kind}:${object.shape ?? object.head ?? ""}`)
      .sort();
  await expect
    .poll(objects, { timeout: 15_000 })
    .toEqual(["arrow:none", "shape:diamond", "shape:rectangle"]);

  // The rectangle, selected, given a heavier dashed line and a fill from the bar.
  await tool(page, "select").click();
  await page.mouse.click(o.x + 100, o.y + 60);
  await page
    .getByRole("button", { name: t("en", "boards.board.style.widths.4"), exact: true })
    .click();
  await page.getByRole("button", { name: t("en", "boards.board.style.dashes.dashed") }).click();
  await page.getByRole("button", { name: t("en", "boards.board.style.fill"), exact: true }).click();
  await page
    .getByRole("radiogroup", { name: t("en", "boards.board.style.fill") })
    .getByRole("radio", { name: t("en", "common.color.amber"), exact: true })
    .click();
  const rectangle = async () =>
    (
      await sql()<{ object: Record<string, unknown> }[]>`
        select n.object from board_node n join board_page p on p.id = n.page_id
        where p.board_id = ${board.id} and n.object->>'shape' = 'rectangle'
      `
    )[0]?.object;
  await expect.poll(rectangle, { timeout: 15_000 }).toEqual({
    kind: "shape",
    shape: "rectangle",
    width: 4,
    dash: "dashed",
    fill: "#ffb224",
    // Rounded unless its corners are chosen sharp.
    round: true,
  });
  await pressHistory(page, "undo");
  await expect
    .poll(rectangle, { timeout: 15_000 })
    .toEqual({ kind: "shape", shape: "rectangle", width: 4, dash: "dashed", round: true });

  // A choice made in the panel hands the keyboard back to the board: Delete removes the selection.
  await page.mouse.click(o.x + 100, o.y + 60);
  await page.getByRole("button", { name: t("en", "boards.board.style.dashes.dotted") }).click();
  await page.keyboard.press("Delete");
  await expect.poll(objects, { timeout: 15_000 }).toEqual(["arrow:none", "shape:diamond"]);
});

test("BRD-39: a text typed in a blue box names no colour of its own, the box keeps its blue", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId, "Couleurs");
  await canvas.open(board.id);
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const o = { x: area.x + 200, y: area.y + 200 };
  // The rectangle tool in hand, blue chosen in the bar, a box drawn: blue.
  await page
    .getByRole("toolbar")
    .getByRole("button", { name: t("en", "boards.board.tools.rectangle") })
    .click();
  await page.getByRole("radio", { name: t("en", "common.color.blue"), exact: true }).click();
  await drag(page, [o.x, o.y], [o.x + 220, o.y + 140]);
  // A double press inside it types a text there.
  await page.mouse.dblclick(o.x + 110, o.y + 70);
  await expect(canvas.words).toBeFocused();
  await page.keyboard.type("Bonjour");
  await page.keyboard.press("Escape");
  const colours = async () =>
    (
      await sql()<{ kind: string; words: string | null; color: string | null }[]>`
        select n.object->>'kind' as kind, n.object->>'text' as words, n.color
        from board_node n join board_page p on p.id = n.page_id
        where p.board_id = ${board.id} and n.kind = 'object'
      `
    )
      .map(({ kind, words, color }) => `${kind}:${words ?? ""}:${color ?? "ink"}`)
      .sort();
  // Typed over the box, the words are its own, which name no colour: it keeps its blue.
  await expect.poll(colours, { timeout: 15_000 }).toEqual(["shape:Bonjour:#1971c2"]);
});

test("BRD-43: a line drawn freehand with the pencil stays on the page, the pencil in hand for the next", async ({
  page,
  account,
  canvas,
}) => {
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const lines = async () =>
    (
      await sql()<{ points: number }[]>`
        select jsonb_array_length(n.object->'points') as points
        from board_node n join board_page p on p.id = n.page_id
        where p.board_id = ${board.id} and n.object->>'kind' = 'draw'
      `
    ).length;
  const pencil = tool(page, "pencil");
  await pencil.click();
  await drag(page, [area.x + 240, area.y + 240], [area.x + 520, area.y + 320]);
  await expect.poll(lines, { timeout: 15_000 }).toBe(1);
  // Still in hand: the next press draws again, with no tool taken anew.
  await expect(pencil).toHaveAttribute("aria-pressed", "true");
  await drag(page, [area.x + 240, area.y + 400], [area.x + 520, area.y + 440]);
  await expect.poll(lines, { timeout: 15_000 }).toBe(2);
  await pressHistory(page, "undo");
  await expect.poll(lines, { timeout: 15_000 }).toBe(1);
});

test("BRD-39: opening a page writes nothing on it, though its texts are measured again as their fonts load", async ({
  page,
  account,
  canvas,
}) => {
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId, "Notes");
  // A width no font gives these words: measured again, they are another.
  const place = { x: 40, y: 40, w: 900, h: 25 };
  await apiWrite(page, organizationId, `/api/v1/pages/${board.page.id}/changes`, {
    changes: [
      {
        op: "create",
        id: crypto.randomUUID(),
        kind: "object",
        object: { kind: "note", text: "Prix à revoir", font: "hand" },
        ...place,
      },
    ],
  });
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/changes")) sent.push(request.url());
  });
  await canvas.open(board.id);
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some((font) => font.family === "Virgil" && font.status === "loaded"),
      ),
    )
    .toBe(true);
  // Past the wait a gesture is written after.
  await page.waitForTimeout(3_000);
  expect(sent).toEqual([]);
  const { x, y, w, h } = (await nodeOf(board.id, "text")) ?? {};
  expect({ x, y, w, h }).toEqual(place);
  await expect(
    page.getByRole("button", { name: t("en", "boards.board.undo"), exact: true }),
  ).toBeDisabled();
});

test("BRD-42: a board with no background of its own wears the reader's theme, and keeps the one chosen in the menu in either theme", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const painted = () =>
    page.evaluate(() => {
      const host = document.querySelector("[data-board-canvas]");
      // The scheme a board's own background asks for is its frame's, the canvas's parent.
      const frame = host?.parentElement;
      if (!host || !frame) throw new Error("no canvas host");
      return {
        scheme: ["light", "dark"].filter((one) => frame.classList.contains(one)).join(" "),
        back: getComputedStyle(host).backgroundColor,
      };
    });
  // No background of its own: no scheme forced, the page's back is the theme's.
  const light = await painted();
  expect(light.scheme).toBe("");
  // Read in the dark theme, the board wears it: another back, still no scheme of its own.
  await applyTheme(page, "dark");
  await canvas.shown();
  const dark = await painted();
  expect(dark.scheme).toBe("");
  expect(dark.back).not.toBe(light.back);

  // A dark background from the menu: the board's, kept by the page, and its inks follow it.
  await page.getByRole("button", { name: t("en", "boards.board.menu"), exact: true }).click();
  await page.getByRole("button", { name: t("en", "boards.menu.preferences") }).click();
  await page
    .getByRole("radiogroup", { name: t("en", "boards.menu.background.label") })
    .getByRole("radio", { name: t("en", "boards.menu.background.names.night") })
    .click();
  const kept = async () =>
    (
      await sql()<{ background: string | null }[]>`
      select background from board where id = ${board.id}
    `
    )[0]?.background ?? null;
  await expect.poll(kept, { timeout: 10_000 }).toBe("#0d1017");
  await expect.poll(async () => (await painted()).scheme, { timeout: 10_000 }).toBe("dark");
  // And the same in the light theme.
  await applyTheme(page, "light");
  await canvas.shown();
  expect(await painted()).toEqual({ scheme: "dark", back: "rgb(13, 16, 23)" });
});

test("BRD-03: one tool draws every container: on the bare page a section is the ground itself, and one drawn inside it is its section", async ({
  page,
  account,
  canvas,
}) => {
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  // The bar offers one container tool, never a zone's beside it.
  await expect(
    page.getByRole("toolbar").getByRole("button", { name: t("en", "boards.board.tools.section") }),
  ).toHaveCount(1);
  const placed = async () =>
    (
      await sql()<{ kind: string; depth: number; held: boolean }[]>`
        select n.kind, n.depth, n.parent_id is not null as held
        from board_node n join board_page p on p.id = n.page_id
        where p.board_id = ${board.id} and n.kind <> 'object' and n.archived_at is null
        order by n.depth
      `
    ).map((row) => [row.kind, row.depth, row.held]);
  await tool(page, "section").click();
  await drag(page, [area.x + 200, area.y + 200], [area.x + 640, area.y + 540]);
  await expect.poll(placed, { timeout: 15_000 }).toEqual([["zone", 0, false]]);
  await tool(page, "section").click();
  await drag(page, [area.x + 260, area.y + 320], [area.x + 480, area.y + 460]);
  const both = [
    ["zone", 0, false],
    ["section", 1, true],
  ];
  await expect.poll(placed, { timeout: 15_000 }).toEqual(both);
  // No refusal said near the pointer, and both still there once the page is read again.
  await expect(page.getByText(t("en", "boards.board.refusal.SECTION_TOO_DEEP"))).toBeHidden();
  await page.reload();
  await canvas.shown();
  expect(await placed()).toEqual(both);
});

test("a click picks the topmost thing under it: a text in a box, the box in a zone", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const o = { x: area.x + 200, y: area.y + 200 };

  // A zone, a box in it, a text in the box.
  await tool(page, "section").click();
  await drag(page, [o.x - 60, o.y - 60], [o.x + 420, o.y + 300]);
  await tool(page, "rectangle").click();
  await drag(page, [o.x, o.y], [o.x + 300, o.y + 200]);
  // Typed beside the box, since over it the words are the box's own, then laid on it.
  await write(canvas, [o.x, o.y + 240], "Login");
  await expect.poll(() => nodeOf(board.id, "text"), { timeout: 15_000 }).toBeDefined();
  const beside = (await nodeOf(board.id, "text"))?.y ?? 0;
  await tool(page, "select").click();
  // On its letters, by its line's middle.
  await drag(page, [o.x + 12, o.y + 252], [o.x + 132, o.y + 90]);
  await expect.poll(async () => (await nodeOf(board.id, "text"))?.y).toBeLessThan(beside);
  await page.reload();
  await canvas.shown();
  const camera = await viewOf(page);
  await tool(page, "select").click();

  const placeOf = async (what: Tool) => {
    const node = await nodeOf(board.id, what);
    return node ? [Math.round(node.x), Math.round(node.y)] : null;
  };
  const before = {
    zone: await placeOf("zone"),
    rectangle: await placeOf("rectangle"),
    text: await placeOf("text"),
  };
  const text = await nodeOf(board.id, "text");
  if (!text) throw new Error("no text");
  const onScreen = (x: number, y: number): [number, number] => [
    camera.left + (x + camera.x) * camera.zoom,
    camera.top + (y + camera.y) * camera.zoom,
  ];

  // Pressed on its letters, the text moves alone.
  const letters = onScreen(text.x + text.w / 2, text.y + text.h / 2);
  await drag(page, letters, [letters[0] + 40, letters[1]]);
  await expect.poll(() => placeOf("text"), { timeout: 10_000 }).not.toEqual(before.text);
  expect(await placeOf("rectangle")).toEqual(before.rectangle);

  // A zone clicked stays selected, for as long as the person looks at it: its name pressed, then a
  // tooltip's delay let pass, which outlasts any timer that would let the selection go.
  const zone = await nodeOf(board.id, "zone");
  if (!zone) throw new Error("no zone");
  const [zoneLeft, zoneTop] = onScreen(zone.x, zone.y);
  const aroundZone: Rect = {
    x: zoneLeft - 16,
    y: zoneTop - 40,
    w: zone.w * camera.zoom + 32,
    h: zone.h * camera.zoom + 56,
  };
  // A click on its bare ground selects it, as its edge and its name do.
  await page.mouse.click(area.x + 20, area.y + area.height - 120);
  await page.mouse.click(zoneLeft + zone.w * camera.zoom - 24, zoneTop + zone.h * camera.zoom - 24);
  await expect
    .poll(() => canvas.selectionIn(aroundZone), { message: "the zone selected by its ground" })
    .toBeGreaterThan(0);
  await page.mouse.click(area.x + 20, area.y + area.height - 120);
  await expect.poll(() => canvas.selectionIn(aroundZone), { message: "nothing selected" }).toBe(0);
  // By its edge, where a press grabs it with all it holds.
  await page.mouse.click(zoneLeft + 1, zoneTop + (zone.h * camera.zoom) / 2);
  await tool(page, "hand").hover();
  await expect(page.locator("[data-slot=tooltip-content]")).toBeVisible();
  expect(await canvas.selectionIn(aroundZone), "the zone still selected").toBeGreaterThan(0);

  // Selected, it takes a colour of its own from the bar, which the page keeps; “Undo” gives
  // it its tint back.
  const colourOf = async () =>
    (await sql()<{ color: string | null }[]>`select color from board_node where id = ${zone.id}`)[0]
      ?.color;
  await page.getByRole("radio", { name: t("en", "common.color.red"), exact: true }).click();
  await expect.poll(colourOf, { timeout: 10_000 }).toBe("#e5484d");
  await pressHistory(page, "undo");
  await expect.poll(colourOf, { timeout: 10_000 }).toBeNull();

  // Pressed inside the box, away from the text, the box moves, never its zone, selected or not.
  const box = await nodeOf(board.id, "rectangle");
  if (!box) throw new Error("no box");
  // Inside the box, below the text.
  const inside = onScreen(box.x + 30, box.y + box.h - 30);
  await drag(page, inside, [inside[0] + 40, inside[1]]);
  await expect.poll(() => placeOf("rectangle"), { timeout: 10_000 }).not.toEqual(before.rectangle);
  expect(await placeOf("zone")).toEqual(before.zone);
});

test("PRJ-08: a board's card shows its page as the browser of who edits it drew it, not a drawing made after it", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  await page
    .getByRole("toolbar")
    .getByRole("button", { name: t("en", "boards.board.tools.rectangle") })
    .click();
  await drag(page, [area.x + 200, area.y + 200], [area.x + 420, area.y + 340]);
  // Sent once the page has stayed as it is a few seconds.
  const captured = async () =>
    (
      await sql()<{ captured: boolean }[]>`
        select captured_at is not null as captured from board_preview where board_id = ${board.id}
      `
    )[0]?.captured ?? false;
  await expect.poll(captured, { timeout: 30_000 }).toBe(true);
  await page.goto(`/projects/${project.id}`);
  const picture = page.getByRole("img", {
    name: t("en", "boards.grid.preview").replace("{name}", "Maquettes app"),
  });
  await expect(picture).toBeVisible();
  // The picture itself, wider than it is tall as the rectangle is: a canvas's capture, decoded.
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth > img.naturalHeight))
    .toBe(true);
});

test("PRJ-08: the picture goes as the person leaves the board, its page not calm yet", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  await tool(page, "rectangle").click();
  await drag(page, [area.x + 200, area.y + 200], [area.x + 420, area.y + 340]);
  const drawnAt = Date.now();
  await page.getByRole("button", { name: t("en", "boards.board.menu"), exact: true }).click();
  const sent = page.waitForResponse(
    (answer) => answer.request().method() !== "GET" && answer.url().includes("/preview"),
  );
  await page
    .getByRole("button", { name: t("en", "boards.menu.back").replace("{project}", "Pomelo") })
    .click();
  await page.waitForURL(`**/projects/${project.id}`);
  expect((await sent).status()).toBeLessThan(300);
  // Before the page would have been calm (`CALM_MS`): it went because the person left.
  expect(Date.now() - drawnAt).toBeLessThan(4000);
});

test("BRD-52: a sticky note takes its words at once and keeps them; the board's menu stacks, copies, locks and frees it", async ({
  page,
  context,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId, "Idées");
  await canvas.open(board.id);
  const objects = async () =>
    await sql()<{ kind: string; text: string | null; locked: string | null }[]>`
      select n.object->>'kind' as kind, n.object->>'text' as text, n.object->>'locked' as locked
      from board_node n join board_page p on p.id = n.page_id
      where p.board_id = ${board.id} and n.kind = 'object'
      order by n.object->>'kind', n.object->>'text'
    `;
  // One shape carries its words.
  const written = (...notes: string[]) => notes.map((note) => `shape:${note}`);
  const kept = async () => (await objects()).map(({ kind, text }) => `${kind}:${text ?? ""}`);
  // The sticky note where the view looks, its caret already in it.
  await page
    .getByRole("toolbar")
    .getByRole("button", { name: t("en", "boards.board.tools.sticky") })
    .click();
  const words = canvas.words;
  await expect(words).toBeVisible();
  await page.keyboard.type("Idée");
  const typed = await words.boundingBox();
  if (!typed) throw new Error("no words box");
  await page.keyboard.press("Escape");
  await expect.poll(kept).toEqual(written("Idée"));
  // One double press opens its words again, in its box, where the caret goes on writing.
  await page.mouse.dblclick(typed.x + typed.width / 2, typed.y + typed.height / 2);
  await expect(words).toBeFocused();
  // Its words are selected whole as they are opened: the caret goes to their end after.
  await expect.poll(() => page.evaluate(() => String(getSelection()))).toBe("Idée");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("!");
  await page.keyboard.press("Escape");
  await expect.poll(kept).toEqual(written("Idée!"));
  const lock = async () => (await objects()).find(({ text }) => text === "Idée!")?.locked;
  // A tag right after it lands beside it, its caret in it too, once the page drew it.
  await page
    .getByRole("toolbar")
    .getByRole("button", { name: t("en", "boards.board.tools.tag") })
    .click();
  await expect(canvas.words).toBeFocused();
  await page.keyboard.type("Urgent");
  // The board is one screen: nothing below it, the legal links included, lets the window scroll
  // and carry the toolbar away while a note's words are typed.
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
  ).toBe(0);
  await page.keyboard.press("Escape");
  await expect.poll(kept).toEqual(written("Idée!", "Urgent"));

  // The secondary button opens the board's menu: it locks the note.
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  await page.mouse.click(middle.x, middle.y + 60, { button: "right" });
  const menu = page.getByRole("menu");
  await expect(
    menu.getByRole("menuitem", { name: t("en", "boards.board.objectMenu.front") }),
  ).toBeVisible();
  // Copied as SVG, its words are still words.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await menu.getByRole("menuitem", { name: t("en", "boards.board.objectMenu.copySvg") }).click();
  await expect(page.getByText(t("en", "boards.board.objectMenu.copySvgDone"))).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^<svg .*>Idée!<\/text>.*<\/svg>$/);
  await page.mouse.click(middle.x, middle.y + 60, { button: "right" });
  await menu.getByRole("menuitem", { name: t("en", "boards.board.objectMenu.lock") }).click();
  await expect.poll(lock).toBe("true");
  // Left, then opened again elsewhere before it has faded, it is under the pointer there.
  await page.mouse.click(middle.x, middle.y - 200, { button: "right" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  // On the bare page, it frees what is locked.
  await page.mouse.click(area.x + 40, area.y + 120, { button: "right" });
  const unlock = menu.getByRole("menuitem", {
    name: t("en", "boards.board.objectMenu.unlockAll"),
  });
  await expect(unlock).toBeVisible();
  await expect
    .poll(async () => {
      const box = await menu.boundingBox();
      return box && [Math.round(box.x - area.x), Math.round(box.y - area.y)];
    })
    .toEqual([40, 122]);
  await unlock.click();
  await expect.poll(lock).toBeNull();
});

test("BRD-06: twenty images dropped at once are all placed around the drop, and one undo takes them back", async ({
  page,
  account,
  canvas,
}) => {
  const { board } = await newBoard(page, account.organization?.id ?? "");
  await canvas.open(board.id);
  const area = page.getByRole("application");
  const box = await area.boundingBox();
  if (!box) throw new Error("no canvas box");
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  const twenty = await page.evaluateHandle(async () => {
    const data = new DataTransfer();
    for (let n = 0; n < 20; n++) {
      const drawn = new OffscreenCanvas(240, n % 2 ? 160 : 240);
      const pen = drawn.getContext("2d");
      if (pen) {
        pen.fillStyle = `hsl(${n * 18} 70% 55%)`;
        pen.fillRect(0, 0, 240, 240);
      }
      const blob = await drawn.convertToBlob({ type: "image/png" });
      data.items.add(new File([blob], `image-${n}.png`, { type: "image/png" }));
    }
    return data;
  });
  await area.dispatchEvent("dragover", { dataTransfer: twenty, ...at });
  await area.dispatchEvent("drop", { dataTransfer: twenty, ...at });
  const placed = async () => {
    const [row] = await sql()<{ n: number }[]>`
      select count(*)::int as n
      from board_node n join board_page p on p.id = n.page_id
      where p.board_id = ${board.id} and n.archived_at is null and n.object->>'kind' = 'image'
    `;
    return row?.n;
  };
  await expect.poll(placed, { timeout: 15_000 }).toBe(20);
  const image = await nodeOf(board.id, "image");
  if (!image) throw new Error("no image");
  const camera = await viewOf(page);
  const seen: Rect = {
    x: camera.left + (image.x + camera.x) * camera.zoom,
    y: camera.top + (image.y + camera.y) * camera.zoom,
    w: image.w * camera.zoom,
    h: image.h * camera.zoom,
  };
  await expect.poll(() => canvas.inkIn(seen)).toBeGreaterThan(0);
  await expect(page.locator("[data-image-failure]")).toBeEmpty();

  await pressHistory(page, "undo");
  await expect.poll(placed, { timeout: 15_000 }).toBe(0);
});
