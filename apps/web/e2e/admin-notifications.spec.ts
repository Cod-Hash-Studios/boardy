import { DAY } from "@app/utils/time";
import { localizedPath } from "../src/i18n/paths";
import { expect, test } from "./fixtures";
import { t } from "./helpers";

// The stack runs no worker, so nothing is sent.

const WORDS = { title: "November news", body: "The product changes this month." } as const;

// `t()` reads a message unformatted, so this picks the plural `one` branch.
function oneOf(message: string, shown: string): string {
  const branch = /one \{([^}]*\{shown\}[^}]*)\}/.exec(message)?.[1] ?? message;
  return branch.replace("{shown}", shown);
}

test("an admin composes an announcement, previews, tests and schedules it", async ({
  page,
  signUp,
}) => {
  const admin = await signUp({ name: "Broadcaster", admin: true });
  await page.goto(localizedPath("en", "/admin/notifications/new"));
  await expect(
    page.getByRole("heading", { level: 1, name: t("en", "broadcasts.newTitle") }),
  ).toBeVisible();

  await page.getByLabel(t("en", "broadcasts.composer.title"), { exact: true }).fill(WORDS.title);
  await page.getByLabel(t("en", "broadcasts.composer.body"), { exact: true }).fill(WORDS.body);
  await page.getByLabel(t("en", "broadcasts.composer.userId")).fill(admin.userId);
  await expect(page.getByText(oneOf(t("en", "broadcasts.audience.count"), "1"))).toBeVisible();
  await page.getByRole("button", { name: t("en", "broadcasts.composer.create") }).click();

  await expect(page.getByRole("heading", { level: 1, name: WORDS.title })).toBeVisible();
  await expect(page.getByText(WORDS.body).first()).toBeVisible();
  await expect(page.locator("iframe[sandbox]")).toHaveCount(1);

  await page.getByRole("button", { name: t("en", "broadcasts.detail.sendTest") }).click();
  await expect(
    page.getByRole("list", { name: t("en", "broadcasts.detail.testResult") }),
  ).toBeVisible();

  await page.getByRole("button", { name: t("en", "broadcasts.schedule.later") }).click();
  // Typed in the locale's order, month first. The day after tomorrow is to come in any zone.
  const [year, month, day] = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10).split("-");
  await page
    .getByRole("textbox", { name: t("en", "broadcasts.schedule.on"), exact: true })
    .fill(`${month}/${day}/${year}`);
  // The label ends with the browser's time zone, so match its start only.
  const timeLabel = t("en", "broadcasts.schedule.time").split("(")[0] ?? "";
  await page.getByLabel(new RegExp(`^${timeLabel.trim()}`)).fill("09:30");
  await page.getByRole("button", { name: t("en", "broadcasts.schedule.submitAt") }).click();
  await expect(page.getByText(t("en", "broadcasts.schedule.scheduled"))).toBeVisible();
  await expect(
    page.getByText(t("en", "broadcasts.status.scheduled"), { exact: true }).first(),
  ).toBeVisible();
});
