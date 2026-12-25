import { BoardCanvas } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { expectScreenInBothThemes, newBoard, t } from "./helpers";

test("BRD-41: a board made public from its share sheet is read by a visitor with no account, and by nobody once the link is taken back", async ({
  page,
  account,
  newContext,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId, "Parcours d'achat");
  await canvas.open(board.id);

  // Private until its link is made, from the share sheet.
  await page.getByRole("button", { name: t("fr", "boards.board.share"), exact: true }).click();
  const made = page.getByRole("switch", { name: t("fr", "boards.board.publicLink.switch") });
  await expect(made).not.toBeChecked();
  await made.click();
  await expect(
    page.getByRole("button", { name: t("fr", "boards.board.publicLink.copy") }),
  ).toBeVisible();
  const tokenOf = async () =>
    (
      await sql()<{ token: string | null }[]>`
      select public_token as token from board where id = ${board.id}
    `
    )[0]?.token ?? null;
  const token = await tokenOf();
  expect(token).toMatch(/^[\w-]{32}$/);

  // A visitor, signed out: the board to look at, no tool, and nothing else of the product.
  const visitor = await (await newContext()).newPage();
  const said = visitor.waitForResponse((answer) => answer.url().includes("/public/board/presence"));
  const looked = new BoardCanvas(visitor);
  const shown = await visitor.goto(`/fr/partage/${token}`);
  expect(shown?.status()).toBe(200);
  await expect(visitor.getByRole("heading", { name: "Parcours d'achat" })).toBeVisible();
  await expect(visitor.getByText(t("fr", "boards.shared.readOnly"))).toBeVisible();
  await looked.shown();
  await expect(visitor.getByRole("toolbar")).toHaveCount(0);
  expect((await visitor.request.get(`/api/v1/boards/${board.id}`)).status()).toBe(401);
  // BRD-08: who is on the board sees that someone reads it by its link: one mark, no name. The
  // share sheet is still open over the board, which hides the bar from the accessibility tree.
  expect((await said).status()).toBe(204);
  await expect(
    page
      .getByRole("list", { name: t("fr", "boards.board.presence.label"), includeHidden: true })
      .locator("[role=img]"),
  ).toBeAttached({ timeout: 15_000 });
  await expectScreenInBothThemes(visitor);

  // Taken back, the address opens nothing.
  await made.click();
  await expect.poll(tokenOf, { timeout: 10_000 }).toBeNull();
  const gone = await visitor.goto(`/fr/partage/${token}`);
  expect(gone?.status()).toBe(404);
});
