import { expect, test } from "./fixtures";
import { expectAccessible, expectFitsPhone, newBoard, t } from "./helpers";
import { PHONE } from "./viewports";

const label = (key: string) => t("en", `library.${key}`);

test("LIB-20 to LIB-25: a reference is found, opened, gone through, put on a board, then started from", async ({
  page,
  account,
}) => {
  const { board } = await newBoard(page, account.organization?.id ?? "");
  await page.goto("/library");
  const wall = page.getByRole("list", { name: label("wall") });
  const shown = wall.locator("li:not([data-gone])");
  await expect(shown.first()).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("searchbox", { name: label("searchLabel") }).fill("a coffee shop");
  await expect(page).toHaveURL(/\/library\?q=a\+coffee\+shop$/);
  await expect(shown.first()).toHaveAttribute("data-reference", /coffee|cafe|kvart/);

  await shown.first().getByRole("button").first().click();
  const opened = page.getByRole("dialog");
  await expect(opened.getByRole("link")).toHaveAttribute("href", /^https:/);
  const first = page.url();
  expect(first).toMatch(/open=/);
  await expectAccessible(page);
  await page.keyboard.press("ArrowRight");
  await expect(page).not.toHaveURL(first);
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(first);

  await opened.getByRole("button", { name: label("put") }).click();
  await page.getByRole("menuitem", { name: new RegExp(board.name) }).click();
  await expect(page.getByText(label("putDone").replace("{board}", board.name))).toBeVisible();

  // Its link opens it, and Escape leaves it on the wall.
  await page.goto(first);
  await expect(opened).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opened).toBeHidden();
  await expect(page).toHaveURL(/\/library\?q=a\+coffee\+shop$/);

  await shown.first().hover();
  await shown
    .first()
    .getByRole("button", { name: label("start"), exact: true })
    .click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(
    page.getByRole("list", { name: t("en", "common.references.attached") }).getByRole("img"),
  ).toHaveCount(1);
});

test("LIB-20, LIB-22: on a phone the wall is two columns and a reference opens whole", async ({
  page,
  account: _account,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/library");
  await expectFitsPhone(page);
  await page.locator(".whole button").first().click();
  await expect(page.getByRole("dialog").getByRole("link")).toBeVisible();
});
