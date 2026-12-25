import { DEFAULT_LOCALE, NOTIFICATION_TYPES } from "@app/types";
import { insertBroadcastRows } from "./db";
import { expect, test } from "./fixtures";
import { paths, t } from "./helpers";

/**
 * The inbox and the preferences, on the core `broadcast_sent` type, so a product that removes the
 * example keeps them. A row's link to an item is `item-notifications.spec.ts`, the example's.
 */

test("the bell counts the unread rows, and marking all read empties it", async ({
  page,
  account,
}) => {
  await insertBroadcastRows(account, 2);
  await page.goto(paths.fr.dashboard);
  const bell = t("fr", "notifications.bell");
  await expect(page.getByRole("button", { name: new RegExp(`^${bell}\\D+2\\D`) })).toBeVisible();

  // The bell opens its list beside it, no page of its own.
  await page.getByRole("button", { name: new RegExp(`^${bell}`) }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: t("fr", "notifications.title") }),
  ).toBeVisible();
  await page.getByRole("button", { name: t("fr", "notifications.markAllRead") }).click();
  await expect(page.getByText(t("fr", "notifications.markedRead"))).toBeVisible();
  await expect(page.getByRole("button", { name: bell, exact: true })).toBeVisible();
});

test("a channel switched off and quiet hours saved stay so after a reload", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.notificationSettings);
  // `exact`: the "Push in this browser" switch also matches while web push is configured.
  const push = page
    .getByRole("listitem")
    // A type's words are the person's own language, a new account's being the default.
    .filter({ hasText: NOTIFICATION_TYPES.broadcast_sent.copy[DEFAULT_LOCALE].label })
    .getByRole("switch", { name: t("fr", "notifications.preferences.channel.push"), exact: true });
  await expect(push).toBeChecked();
  await push.click();
  await expect(page.getByText(t("fr", "notifications.preferences.saved"))).toBeVisible();
  await expect(push).not.toBeChecked();

  for (const [name, clock] of [
    ["from", "22:00"],
    ["to", "07:00"],
  ] as const) {
    await page
      .getByLabel(t("fr", `notifications.preferences.quiet.${name}`), { exact: true })
      .click();
    await page.getByRole("option", { name: clock }).click();
  }
  await page.getByRole("button", { name: t("fr", "notifications.preferences.quiet.save") }).click();
  await expect(page.getByText(t("fr", "notifications.preferences.quiet.saved"))).toBeVisible();

  await page.reload();
  await expect(push).not.toBeChecked();
  await expect(
    page.getByLabel(t("fr", "notifications.preferences.quiet.from"), { exact: true }),
  ).toHaveText("22:00");
  await expect(
    page.getByLabel(t("fr", "notifications.preferences.quiet.to"), { exact: true }),
  ).toHaveText("07:00");
});
