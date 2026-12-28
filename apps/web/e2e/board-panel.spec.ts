import type { Page } from "@playwright/test";
import { drag } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { apiWrite, applyTheme, expectAccessible, newBoard, pressHistory, t } from "./helpers";
import { seedDesign } from "./seed-screens";

const button = (page: Page, key: string) =>
  page.getByRole("button", { name: t("en", key), exact: true });

const areaOf = async (page: Page) => {
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  return area;
};

test("BRD-39: the screens selected are lined up from the panel, one step undone, and a shape takes a colour of the project", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedDesign(page, organizationId);
  await apiWrite(page, organizationId, `/api/v1/pages/${seeded.pageId}/changes`, {
    changes: [{ op: "moveScreen", id: seeded.cart, x: 500, y: 160 }],
  });
  const tops = async () =>
    (
      await sql()<{ y: number }[]>`
        select y from screen where page_id = ${seeded.pageId} and archived_at is null order by x
      `
    ).map(({ y }) => Number(y));
  expect(await tops()).toEqual([0, 160, 0]);
  await canvas.open(seeded.boardId);
  const area = await areaOf(page);
  await page.mouse.click(area.x + 40, area.y + area.height - 160);
  await page.keyboard.press("ControlOrMeta+a");
  await button(page, "boards.board.style.arrange.bottom").click();
  await expect.poll(tops, { timeout: 15_000 }).toEqual([160, 160, 160]);
  await pressHistory(page, "undo");
  await expect.poll(tops, { timeout: 15_000 }).toEqual([0, 160, 0]);

  await page.keyboard.press("Escape");
  await button(page, "boards.board.tools.rectangle").click();
  await page.getByRole("button", { name: t("en", "boards.board.style.fill"), exact: true }).click();
  await page
    .getByRole("radiogroup", { name: t("en", "boards.board.style.fill") })
    .getByRole("radio", { name: "creme", exact: true })
    .click();
  await drag(
    page,
    [area.x + 60, area.y + area.height - 260],
    [area.x + 220, area.y + area.height - 160],
  );
  await expect
    .poll(
      async () =>
        (
          await sql()<{ fill: string }[]>`
            select object->>'fill' as fill from board_node
            where page_id = ${seeded.pageId} and kind = 'object'
          `
        ).map(({ fill }) => fill),
      { timeout: 15_000 },
    )
    .toEqual(["#fbf1e6"]);
});

test("BRD-48: a width typed is every selected thing's, from its corner, in one step, a line's points with it and a text left alone", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(60_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  const box = (x: number, w: number, h: number, object: object) => ({
    op: "create",
    id: crypto.randomUUID(),
    kind: "object",
    object,
    x,
    y: 0,
    w,
    h,
  });
  const seeded = [
    box(0, 200, 100, { kind: "shape", shape: "rectangle", fill: "#ffe9d6" }),
    box(300, 100, 50, {
      kind: "draw",
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 50 },
        { x: 100, y: 10 },
      ],
    }),
    box(500, 160, 40, { kind: "note", text: "Un mot" }),
  ];
  await apiWrite(page, organizationId, `/api/v1/pages/${board.page.id}/changes`, {
    changes: seeded,
  });
  const kept = async () =>
    (
      await sql()<{ x: number; w: number; h: number; points: { x: number; y: number }[] | null }[]>`
        select x, w, h, object->'points' as points from board_node
        where page_id = ${board.page.id} order by x
      `
    ).map(({ x, w, h, points }) => [x, w, h, ...(points?.map((point) => point.x) ?? [])]);
  const before = await kept();
  expect(before).toEqual([
    [0, 200, 100],
    [300, 100, 50, 0, 40, 100],
    [500, 160, 40],
  ]);
  await canvas.open(board.id);
  await page.locator("[data-board-canvas]").focus();
  await page.keyboard.press("ControlOrMeta+a");

  const width = page.getByRole("textbox", { name: t("en", "boards.board.style.box.width") });
  await expect(width).toHaveValue("");
  await expect(width).toHaveAttribute("placeholder", t("en", "boards.board.style.box.mixed"));

  // What is no size, or what Escape takes back, changes nothing.
  await width.fill("large");
  await width.press("Enter");
  await expect(width).toHaveValue("");
  await width.fill("999");
  await width.press("Escape");
  await expect(width).toHaveValue("");

  await width.fill("240,4");
  await width.press("Enter");
  await expect(width).toHaveValue("240");
  await expect.poll(kept, { timeout: 10_000 }).toEqual([
    [0, 240, 100],
    [300, 240, 50, 0, 96, 240],
    [500, 160, 40],
  ]);
  // The field keeps its own ⌘Z (BRD-26): the board's is asked for from the bar.
  await button(page, "boards.board.undo").click();
  await expect.poll(kept, { timeout: 10_000 }).toEqual(before);
});

test("BRD-39, HIS-01: the look of a shape, its menu and the versions are readable by all, in both themes", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const { board } = await newBoard(page, account.organization?.id ?? "");
  await canvas.open(board.id);
  const area = await areaOf(page);
  const [x, y] = [area.x + 300, area.y + 260];
  await button(page, "boards.board.tools.rectangle").click();
  await drag(page, [x, y], [x + 200, y + 120]);
  const panel = page.getByRole("region", { name: t("en", "boards.board.style.label") });
  await expect(panel).toBeVisible();
  // Read again before the shape is written, the board would open without it.
  const saved = t("en", "boards.board.save.saved").replace("{time}", "");
  await expect(page.getByRole("status").filter({ hasText: saved })).toBeAttached();
  for (const theme of ["light", "dark"] as const) {
    await applyTheme(page, theme);
    await canvas.shown();
    // Read again with the page, it is pressed once it is drawn.
    await expect.poll(() => canvas.inkIn({ x: x - 4, y: y + 40, w: 8, h: 20 })).toBeGreaterThan(0);
    await page.mouse.click(x + 100, y + 60);
    await expect(panel).toBeVisible();
    await expectAccessible(page);
    await page.mouse.click(x + 100, y + 60, { button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await button(page, "boards.board.more").click();
    await page.getByRole("menuitem", { name: t("en", "boards.board.versions.open") }).click();
    await expect(
      page.getByRole("region", { name: t("en", "boards.board.versions.title") }),
    ).toBeVisible();
    await expectAccessible(page);
  }
});

test("BRD-39: a button of the bars pressed with the pointer leaves the keys to the board", async ({
  page,
  account,
  canvas,
}) => {
  const { board } = await newBoard(page, account.organization?.id ?? "");
  await canvas.open(board.id);
  const rectangle = button(page, "boards.board.tools.rectangle");
  const keysAreTheBoards = async () => {
    await page.keyboard.press("r");
    await expect(rectangle).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("v");
    await expect(rectangle).toHaveAttribute("aria-pressed", "false");
  };
  for (const pressed of [
    button(page, "boards.board.layers.open"),
    page.getByRole("button", { name: /^Comments/ }),
    page.locator("[data-board-zoom]"),
  ]) {
    await pressed.click();
    await keysAreTheBoards();
  }

  // Another page opened is another canvas: the keys are its own.
  const tab = (name: string) => page.getByRole("button", { name, exact: true });
  for (const [pressed, opened] of [
    [button(page, "boards.board.newPage"), tab("Page 2")],
    [tab("Page 1"), tab("Page 1")],
  ] as const) {
    await pressed.click();
    await expect(opened).toHaveAttribute("aria-current", "page");
    await canvas.shown();
    await keysAreTheBoards();
  }
});

test("BRD-55, BRD-63: the whole page is listed with what each section holds, a line brings what it names, a drawing is found by its words", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedDesign(page, organizationId);
  const [zone, note] = [crypto.randomUUID(), crypto.randomUUID()];
  await apiWrite(page, organizationId, `/api/v1/pages/${seeded.pageId}/changes`, {
    changes: [
      { op: "create", id: zone, kind: "zone", name: "Paiement", x: 6000, y: 4000, w: 900, h: 700 },
      {
        ...{ op: "create", id: note, kind: "object", parentId: zone },
        ...{ x: 6100, y: 4100, w: 220, h: 30 },
        object: { kind: "note", text: "Payer en deux fois" },
      },
    ],
  });
  await canvas.open(seeded.boardId);
  await button(page, "boards.board.layers.open").click();
  const layers = page.getByRole("region", { name: t("en", "boards.board.layers.panel") });
  const line = (kind: string, name: string) =>
    layers.getByRole("treeitem", {
      name: `${t("en", `boards.board.layers.kinds.${kind}`)} · ${name}`,
    });
  await expect(line("section", "Paiement")).toHaveAttribute("aria-level", "1");
  await expect(line("text", "Payer en deux fois")).toHaveAttribute("aria-level", "2");
  await expect(line("screen", "Panier")).toBeVisible();
  await expectAccessible(page);

  // Far from what shows: pressed, it is selected and in the view, then locked from its line.
  await line("text", "Payer en deux fois").click();
  await expect(
    page.getByRole("region", { name: t("en", "boards.board.style.label") }),
  ).toBeVisible();
  await expect(canvas.screenNamed("Panier")).not.toBeInViewport();
  await line("text", "Payer en deux fois")
    .getByRole("button", { name: t("en", "boards.board.layers.lock") })
    .click();
  await expect
    .poll(
      async () =>
        (await sql()`select object->>'locked' as locked from board_node where id = ${note}`)[0],
      { timeout: 15_000 },
    )
    .toEqual({ locked: "true" });
  await expect(
    line("text", "Payer en deux fois").getByRole("button", {
      name: t("en", "boards.board.layers.unlock"),
    }),
  ).toBeVisible();

  // A screen's line is gone into, and left by the page's name.
  await line("screen", "Panier").click();
  await expect(
    layers.getByRole("tree", { name: t("en", "boards.board.layers.tree") }),
  ).toBeVisible();
  await expect(canvas.screenNamed("Panier")).toBeInViewport();
  await layers.getByRole("button", { name: /Page 1/ }).click();
  await expect(line("screen", "Panier")).toHaveAttribute("aria-selected", "true");

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: t("en", "boards.palette.title") });
  await palette.getByRole("combobox").fill("deux fois");
  await expect(palette.locator("[role=option][data-highlighted]")).toHaveText("Payer en deux fois");
  await page.keyboard.press("Enter");
  await expect(line("text", "Payer en deux fois")).toHaveAttribute("aria-selected", "true");
});
