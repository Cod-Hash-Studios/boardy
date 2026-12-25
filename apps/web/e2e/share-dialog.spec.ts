import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { applyTheme, newBoard, t } from "./helpers";

/** The share dialog's invite row: the email takes the room, the role keeps its own width. */

// The board's « Partager » on the computer; the phone's board offers none, the project's page does.
const VIEWPORTS = [
  { name: "computer", width: 1440, height: 900, button: "boards.board.share" },
  { name: "phone", width: 390, height: 844, button: "projects.share" },
] as const;

async function openShare(page: Page, button: string) {
  await page.getByRole("button", { name: t("fr", button) }).click();
  const sheet = page.getByRole("dialog");
  const email = sheet.getByLabel(t("fr", "access.share.emailLabel"));
  await expect(email).toBeVisible();
  return { sheet, email };
}

for (const viewport of VIEWPORTS) {
  test(`the invite row gives the email the room, on the ${viewport.name}, and the invite goes`, async ({
    page,
    account,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const organizationId = account.organization?.id ?? "";
    const { project, board } = await newBoard(page, organizationId);

    for (const theme of ["light", "dark"] as const) {
      await page.goto(
        viewport.name === "computer" ? `/fr/tableaux/${board.id}` : `/fr/projects/${project.id}`,
      );
      await applyTheme(page, theme);
      const { sheet, email } = await openShare(page, viewport.button);
      // The row the email stands in: the field's own block, then the row holding it.
      const row = email.locator("xpath=ancestor::div[contains(@class, 'sm:flex-row')][1]");
      const [field, whole] = await Promise.all([email.boundingBox(), row.boundingBox()]);
      if (!field || !whole) throw new Error("no invite row");
      await sheet.screenshot({
        path: test.info().outputPath(`share-${viewport.width}-${theme}.png`),
      });
      // The email takes what the role and the button leave: half the row at least in the dialog's
      // 448 px, the whole of it on the phone, where the row is a column.
      expect
        .soft(field.width / whole.width, "the email's share of its row")
        .toBeGreaterThanOrEqual(viewport.name === "computer" ? 0.5 : 0.95);
      // The role keeps its own width: its words are never cut.
      const role = sheet.getByRole("combobox");
      expect
        .soft(await role.evaluate((el) => el.scrollWidth - el.clientWidth), "the role cut")
        .toBeLessThanOrEqual(0);
      await page.keyboard.press("Escape");
    }

    // Inviting still works.
    const { sheet, email } = await openShare(page, viewport.button);
    const guest = `invite-${crypto.randomUUID().slice(0, 8)}@example.com`;
    await email.fill(guest);
    await sheet.getByRole("button", { name: t("fr", "access.share.invite") }).click();
    await expect(page.getByText(`${guest} est invité.`)).toBeVisible({ timeout: 10_000 });
  });
}
