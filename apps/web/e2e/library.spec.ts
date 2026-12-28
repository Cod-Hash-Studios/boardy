import type { Page } from "@playwright/test";
import { drag } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { expectAccessible, t } from "./helpers";
import { openBoard, seedShop } from "./seed-shop";
import { PHONE } from "./viewports";

const label = (key: string) => t("en", `boards.board.library.${key}`);
const panelOf = (page: Page) => page.getByRole("region", { name: label("title"), exact: true });

/** The pictures and the credits on a page, and the section they are in. */
async function pinnedOn(pageId: string) {
  return sql()<{ kind: string; text: string | null; section: string | null; middle: number }[]>`
    select n.object->>'kind' as kind, n.object->>'text' as text, s.name as section,
      (n.x + n.w / 2)::float as middle
    from board_node n left join board_node s on s.id = n.parent_id
    where n.page_id = ${pageId} and n.kind = 'object' and n.archived_at is null
    order by n.x, n.y
  `;
}

test("LIB-13 to LIB-16: from the board, a reference is found, dragged where it goes, put by its button, and never twice", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const shop = await seedShop(page, account.organization?.id ?? "");
  // Empty ground in the middle of the window, at a tenth of its size.
  await openBoard(page, shop, { x: 1800, y: 3000, zoom: 0.25 });
  const open = page.getByRole("button", { name: label("title"), exact: true });
  await open.click();
  const panel = panelOf(page);
  await expect(panel.getByRole("searchbox")).toBeFocused();
  const cards = panel.locator("[data-reference]");
  await expect(cards.first()).toBeVisible();
  await expectAccessible(page);

  // The layers take its place, and it takes theirs.
  await page
    .getByRole("button", { name: t("en", "boards.board.layers.open"), exact: true })
    .click();
  await expect(panel).toBeHidden();
  await expect(
    page.getByRole("region", { name: t("en", "boards.board.layers.panel") }),
  ).toBeVisible();
  await page.locator("[data-board-canvas]").focus();
  await page.keyboard.press("Shift+I");
  await expect(panel).toBeVisible();
  await expect(
    page.getByRole("region", { name: t("en", "boards.board.layers.panel") }),
  ).toBeHidden();

  const found = page.waitForResponse((answer) => answer.url().includes("words=a+coffee+shop"));
  await panel.getByRole("searchbox").fill("a coffee shop");
  await found;
  await expect(cards.first()).toHaveAttribute("data-reference", /coffee|cafe|kvart/);
  const box = await cards.first().boundingBox();
  if (!box) throw new Error("no card");
  await drag(page, [box.x + 40, box.y + 40], [900, 450]);
  await expect.poll(async () => (await pinnedOn(shop.pageId)).length).toBe(2);
  const [first, second] = await pinnedOn(shop.pageId);
  expect([first?.section, second?.section]).toEqual([null, null]);
  // Where it was let go: 900 across a window whose middle, 720, is at 1800, four units a pixel.
  expect(Math.abs((first?.middle ?? 0) - 2520)).toBeLessThan(8);

  // The same again is shown, not put twice; another one goes beside it, by its button.
  await cards.nth(0).focus();
  const buttons = panel.getByRole("button", { name: label("take") });
  await buttons.nth(0).press("Enter");
  await cards.nth(1).focus();
  await buttons.nth(1).press("Enter");
  await expect.poll(async () => (await pinnedOn(shop.pageId)).length).toBe(4);
  // Pressed with the pointer, a third is in the hand until the next press on the board.
  await cards.nth(2).hover();
  await buttons.nth(2).click();
  await expect(page.locator(".library-held")).toBeVisible();
  await page.mouse.move(1000, 300, { steps: 6 });
  await page.mouse.click(1000, 300);
  await expect.poll(async () => (await pinnedOn(shop.pageId)).length).toBe(6);
  await expect(page.locator(".library-held")).toHaveCount(0);
  const credits = (await pinnedOn(shop.pageId)).flatMap(({ text }) => (text ? [text] : []));
  expect(new Set(credits).size).toBe(3);
  for (const said of credits) expect(said).toMatch(/^.+\nhttps:\/\//);
});

test("LIB-16: on a phone the library is a sheet to look through", async ({ page, account }) => {
  test.setTimeout(120_000);
  const shop = await seedShop(page, account.organization?.id ?? "");
  await page.setViewportSize(PHONE);
  await page.goto(`/boards/${shop.boardId}`);
  await page.getByRole("button", { name: label("title"), exact: true }).click();
  const sheet = page.getByRole("dialog", { name: label("title") });
  await sheet.locator("[data-reference]").first().click();
  await expect(sheet.getByRole("link")).toHaveAttribute("href", /^https:/);
  await expect(sheet.getByRole("button", { name: label("take") })).toHaveCount(0);
});
