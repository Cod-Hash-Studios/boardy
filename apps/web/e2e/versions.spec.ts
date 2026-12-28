import { drag } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { newBoard, t, writeScreen } from "./helpers";

test("HIS-01 to HIS-05: a state named is listed, looked at read-only, left for today untouched, then restored, what it replaced kept in the history", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await canvas.open(board.id);
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const tool = (name: string) =>
    page.getByRole("toolbar").getByRole("button", { name: t("en", `boards.board.tools.${name}`) });
  const shapes = async () =>
    (
      await sql()<{ shape: string }[]>`
        select n.object->>'shape' as shape from board_node n join board_page p on p.id = n.page_id
        where p.board_id = ${board.id} and n.kind = 'object' and n.archived_at is null
        order by 1
      `
    ).map((row) => row.shape);
  await tool("rectangle").click();
  await drag(page, [area.x + 200, area.y + 200], [area.x + 400, area.y + 320]);
  await expect.poll(shapes, { timeout: 15_000 }).toEqual(["rectangle"]);

  // HIS-03, HIS-01: the state of now, named, is the history's first line.
  await page.getByRole("button", { name: t("en", "boards.board.more"), exact: true }).click();
  await page.getByRole("menuitem", { name: t("en", "boards.board.versions.open") }).click();
  const history = page.getByRole("region", { name: t("en", "boards.board.versions.title") });
  await expect(history.getByText(t("en", "boards.board.versions.empty.title"))).toBeVisible();
  await history
    .getByRole("textbox", { name: t("en", "boards.board.versions.nameLabel") })
    .fill("Avant le cercle");
  await history.getByRole("button", { name: t("en", "boards.board.versions.name") }).click();
  const line = history.getByRole("button", { name: /Avant le cercle/ });
  await expect(line).toBeVisible({ timeout: 15_000 });

  // Since then, an ellipse.
  await page.keyboard.press("Escape");
  await tool("ellipse").click();
  await drag(page, [area.x + 520, area.y + 200], [area.x + 680, area.y + 320]);
  await expect.poll(shapes, { timeout: 15_000 }).toEqual(["ellipse", "rectangle"]);

  // HIS-02: looked at, the board shows the version, with no tool in hand.
  await line.click();
  const back = page.getByRole("button", { name: t("en", "boards.board.versions.back") });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  await canvas.shown();

  // HIS-05: back to today, nothing changed.
  await back.click();
  await expect(page.getByRole("toolbar")).toHaveCount(1);
  expect(await shapes()).toEqual(["ellipse", "rectangle"]);

  // HIS-04: restored, the board is as the version held it, and what it replaced is kept.
  await history.getByRole("button", { name: /Avant le cercle/ }).click();
  await page.getByRole("button", { name: t("en", "boards.board.versions.restore") }).click();
  await expect(page.getByText(t("en", "boards.board.versions.restored"))).toBeVisible({
    timeout: 15_000,
  });
  await expect.poll(shapes, { timeout: 15_000 }).toEqual(["rectangle"]);
  await expect(page.getByRole("toolbar")).toHaveCount(1);
  const kinds = (
    await sql()<{ kind: string }[]>`
      select kind from board_version where board_id = ${board.id} order by created_at desc, id desc
    `
  ).map((row) => row.kind);
  expect(kinds).toEqual(["restore", "named"]);
});

test("HIS-01, AGT-09: an agent's pass under way is said above the versions, and becomes a version once the board is changed by hand", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  await writeScreen(
    page,
    organizationId,
    { projectId: project.id, boardId: board.id, pageId: board.page.id },
    { x: 600, y: 80, w: 390, h: 844 },
  );
  await canvas.open(board.id);
  await page.getByRole("button", { name: t("en", "boards.board.more"), exact: true }).click();
  await page.getByRole("menuitem", { name: t("en", "boards.board.versions.open") }).click();
  const history = page.getByRole("region", { name: t("en", "boards.board.versions.title") });
  // The e2e reader of messages fills no placeholder: the agent's name is put in here.
  const of = (key: string) => t("en", key).replace("{agent}", "Claude Code · e2e");
  const underWay = history.getByText(of("boards.board.versions.underWay.title"));
  await expect(underWay).toBeVisible();

  // A change by hand closes the pass: it is a version now, and nothing is said under way.
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  await page
    .getByRole("toolbar")
    .getByRole("button", { name: t("en", "boards.board.tools.rectangle") })
    .click();
  await drag(page, [area.x + 120, area.y + 200], [area.x + 320, area.y + 320]);
  await expect(
    history.getByRole("button", { name: of("boards.board.versions.kinds.pass") }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(underWay).toBeHidden();
});
