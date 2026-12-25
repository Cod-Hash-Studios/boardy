import { LOCALES } from "@app/types";
import { localizedPath } from "../src/i18n/paths";
import { LEGAL_PAGES } from "../src/i18n/public-pages";
import { namedBy, STORAGES, type StorageKind } from "../src/legal/storages";
import { expect, test } from "./fixtures";
import { applyTheme, paths, t } from "./helpers";

// What each page says is tested in `apps/web/tests/legal-pages.test.tsx`.

for (const page of Object.values(LEGAL_PAGES))
  for (const locale of LOCALES) {
    const path = localizedPath(locale, page.pathname);
    test(`${path} answers without a session`, async ({ request }) => {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status()).toBe(200);
    });
  }

test.describe("the storages", () => {
  // No consent yet, so the banner asks.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("everything a signed-in browser keeps is named on the cookies page", async ({
    page,
    account: _account,
  }) => {
    await page.goto(paths.en.dashboard);
    const banner = page.getByRole("region", { name: t("en", "common.consent.title") });
    await banner.getByRole("button", { name: t("en", "common.consent.accept") }).click();
    await expect(banner).toBeHidden();
    await applyTheme(page, "dark");
    // The theme's preset, its own cookie (`board-theme`), chosen in the settings' preferences.
    await page.goto(paths.en.preferences);
    await page.getByRole("radio", { name: t("en", "account.theme.presets.warm") }).click();
    await expect(page.locator("html")).toHaveAttribute("data-preset", "warm");

    const held = async (): Promise<{ kind: StorageKind; name: string }[]> => {
      const stores = await page.evaluate(() => ({
        localStorage: Object.keys(window.localStorage),
        sessionStorage: Object.keys(window.sessionStorage),
      }));
      return [
        ...(await page.context().cookies()).map((cookie) => ({
          kind: "cookie" as const,
          name: cookie.name,
        })),
        ...stores.localStorage.map((name) => ({ kind: "localStorage" as const, name })),
        ...stores.sessionStorage.map((name) => ({ kind: "sessionStorage" as const, name })),
      ];
    };
    // The analytics SDK writes its storage only once it has started.
    await expect
      .poll(async () => (await held()).some(({ name }) => name.startsWith("ph_")))
      .toBe(true);

    const unnamed = (await held()).filter(
      ({ kind, name }) =>
        !STORAGES.some((storage) => storage.kinds.includes(kind) && namedBy(storage.name, name)),
    );
    expect(unnamed).toEqual([]);
  });
});
