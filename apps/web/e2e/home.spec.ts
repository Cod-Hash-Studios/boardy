import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectAccessible, expectFitsPhone, newBoard, paths, t } from "./helpers";
import { PHONE } from "./viewports";

const field = (page: Page) =>
  page.getByRole("textbox", { name: t("en", "start.arrival.title"), exact: true });
const attached = (page: Page) =>
  page.getByRole("list", { name: t("en", "common.references.attached") }).getByRole("img");

test("STA-28, STA-29: the home asks what to make, takes a picture of the shelf, and the start opens on both", async ({
  page,
  account,
}) => {
  const { board } = await newBoard(page, account.organization?.id ?? "");
  await page.goto(paths.en.dashboard);
  await expect(field(page)).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(board.name) })).toBeVisible();
  await expectAccessible(page);

  const shelf = page.getByRole("region", { name: t("en", "start.home.shelf") });
  await shelf.getByRole("button").nth(1).click();
  await expect(attached(page)).toHaveCount(1);
  await field(page).fill("A page for a small coffee roaster");
  await field(page).press("Enter");

  await expect(page).toHaveURL(new RegExp(`${paths.en.start}$`));
  await expect(page.getByRole("textbox", { name: t("en", "start.references.words") })).toHaveValue(
    "A page for a small coffee roaster",
  );
  await expect(attached(page)).toHaveCount(1);
});

test("STA-28: the home fits a phone", async ({ page, account: _account }) => {
  await page.setViewportSize(PHONE);
  await page.goto(paths.en.dashboard);
  await expect(field(page)).toBeVisible();
  await expectFitsPhone(page);
});
