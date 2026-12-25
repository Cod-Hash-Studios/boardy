import { DEFAULT_LOCALE, LOCALES } from "@app/types";
import { DAY } from "@app/utils/time";
import { localizedPath } from "../src/i18n/paths";
import { expect, test } from "./fixtures";
import { t } from "./helpers";

// The stack runs no worker, so nothing is sent.

/** The announcement's words in each locale. */
const WORDS = {
  fr: { title: "Nouveautés de novembre", body: "Le produit change ce mois-ci." },
  en: { title: "November news", body: "The product changes this month." },
} as const;

// `t()` reads a message unformatted, so this picks the plural `one` branch.
function oneOf(message: string, shown: string): string {
  const branch = /one \{([^}]*\{shown\}[^}]*)\}/.exec(message)?.[1] ?? message;
  return branch.replace("{shown}", shown);
}

test("an admin composes an announcement in two locales, previews, tests and schedules it", async ({
  page,
  signUp,
}) => {
  const admin = await signUp({ name: "Broadcaster", admin: true });
  await page.goto(localizedPath("fr", "/admin/notifications/new"));
  await expect(
    page.getByRole("heading", { level: 1, name: t("fr", "broadcasts.newTitle") }),
  ).toBeVisible();

  // The default locale's section comes first, the other after it.
  const other = LOCALES.find((locale) => locale !== DEFAULT_LOCALE) ?? DEFAULT_LOCALE;
  const titles = page.getByLabel(t("fr", "broadcasts.composer.title"), { exact: true });
  const bodies = page.getByLabel(t("fr", "broadcasts.composer.body"), { exact: true });
  await titles.nth(0).fill(WORDS[DEFAULT_LOCALE].title);
  await bodies.nth(0).fill(WORDS[DEFAULT_LOCALE].body);
  await titles.nth(1).fill(WORDS[other].title);
  await bodies.nth(1).fill(WORDS[other].body);
  await page.getByLabel(t("fr", "broadcasts.composer.userId")).fill(admin.userId);
  await expect(page.getByText(oneOf(t("fr", "broadcasts.audience.count"), "1"))).toBeVisible();
  await page.getByRole("button", { name: t("fr", "broadcasts.composer.create") }).click();

  // Named by the default locale's words; previewed in the page's language, the other a click away.
  await expect(
    page.getByRole("heading", { level: 1, name: WORDS[DEFAULT_LOCALE].title }),
  ).toBeVisible();
  await expect(page.getByText(WORDS.fr.body).first()).toBeVisible();
  await page.getByRole("button", { name: t("fr", "common.locale.en") }).click();
  await expect(page.getByText(WORDS.en.body).first()).toBeVisible();
  await expect(page.locator("iframe[sandbox]")).toHaveCount(1);

  await page.getByRole("button", { name: t("fr", "broadcasts.detail.sendTest") }).click();
  await expect(
    page.getByRole("list", { name: t("fr", "broadcasts.detail.testResult") }),
  ).toBeVisible();

  await page.getByRole("button", { name: t("fr", "broadcasts.schedule.later") }).click();
  // Typed in French order, day first. The day after tomorrow is to come in any zone.
  const [year, month, day] = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10).split("-");
  await page
    .getByRole("textbox", { name: t("fr", "broadcasts.schedule.on"), exact: true })
    .fill(`${day}/${month}/${year}`);
  // The label ends with the browser's time zone, so match its start only.
  const timeLabel = t("fr", "broadcasts.schedule.time").split("(")[0] ?? "";
  await page.getByLabel(new RegExp(`^${timeLabel.trim()}`)).fill("09:30");
  await page.getByRole("button", { name: t("fr", "broadcasts.schedule.submitAt") }).click();
  await expect(page.getByText(t("fr", "broadcasts.schedule.scheduled"))).toBeVisible();
  await expect(
    page.getByText(t("fr", "broadcasts.status.scheduled"), { exact: true }).first(),
  ).toBeVisible();
});
