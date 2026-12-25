import { localePrefix } from "@app/types";
import { DEFAULT_PRESET, PRESET_COOKIE } from "../src/lib/theme-preset";
import { expect, test } from "./fixtures";
import { expectFitsPhone, paths, t } from "./helpers";
import { PHONE } from "./viewports";

test("the profile renames the user and the English locale works end to end", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.en.profile);
  await expect(
    page.getByRole("heading", { level: 1, name: t("en", "account.profile") }),
  ).toBeVisible();
  await page.getByLabel(t("en", "account.name")).fill("Owner Renamed");
  await page.getByRole("button", { name: t("en", "account.save") }).click();
  await expect(page.getByText(t("en", "account.saved"))).toBeVisible();
  await page.goto(paths.en.dashboard);
  // The account menu's button starts with the person's name.
  await expect(
    page.getByRole("button", {
      name: new RegExp(`^Owner Renamed .*, ${t("en", "common.nav.account")}$`),
    }),
  ).toBeVisible();
});

test("an email change shows the current address until the new one is confirmed", async ({
  page,
  account,
}) => {
  await page.goto(paths.en.profile);
  const field = page.getByLabel(t("en", "account.email"));
  await field.fill("renamed@example.test");
  await page.getByRole("button", { name: t("en", "account.changeEmail") }).click();
  await expect(
    page.getByText(t("en", "account.emailChangeRequested").replace("{email}", account.email)),
  ).toBeVisible();
  await expect(field).toHaveValue(account.email);
});

// `accessibility.spec.ts` measures the page at rest. This measures the open sheet.
test("on a phone the sidebar is a sheet the header opens, and it fits the screen", async ({
  page,
  account: _account,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(paths.fr.dashboard);
  await page.getByRole("button", { name: t("fr", "common.ui.toggleSidebar") }).click();
  // Anchored, because a string name matches by substring and « Supprimer mon
  // compte » contains « Mon compte ».
  await expect(
    page.getByRole("button", { name: new RegExp(`, ${t("fr", "common.nav.account")}$`) }),
  ).toBeVisible();
  await expectFitsPhone(page);
});

test("the locale menu says which language is on, and switching keeps the page", async ({
  page,
  account: _account,
}) => {
  // `exact: true` throughout: a substring match on a short label can hit
  // another element and fail strict mode.
  await page.goto(paths.fr.dashboard);
  // The language is a submenu of the person's menu.
  await page
    .getByRole("button", { name: new RegExp(`, ${t("fr", "common.nav.account")}$`) })
    .click();
  await page.getByRole("menuitem", { name: t("fr", "common.locale.label"), exact: true }).click();
  const french = page.getByRole("menuitemradio", {
    name: t("fr", "common.locale.fr"),
    exact: true,
  });
  const english = page.getByRole("menuitemradio", {
    name: t("fr", "common.locale.en"),
    exact: true,
  });
  // Checked, not `disabled`: a screen reader reads disabled as unavailable.
  await expect(french).toHaveAttribute("aria-checked", "true");
  await expect(english).toHaveAttribute("aria-checked", "false");

  await english.click();
  // The default locale's pages carry no prefix: the switch lands on its bare path.
  await expect(page).toHaveURL(new RegExp(`${localePrefix("en")}/dashboard$`));
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("dark mode toggles the html class, and the person's menu says which theme is on", async ({
  page,
  account: _account,
}) => {
  // `menuitemradio` so the current theme is announced.
  // The scheme is a submenu of the person's menu.
  const openMenu = async () => {
    await page
      .getByRole("button", { name: new RegExp(`, ${t("fr", "common.nav.account")}$`) })
      .click();
    await page.getByRole("menuitem", { name: t("fr", "common.theme.label"), exact: true }).click();
  };
  const option = (key: string) =>
    page.getByRole("menuitemradio", { name: t("fr", `common.theme.${key}`) });

  await page.goto(paths.fr.dashboard);
  await openMenu();
  await option("dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  await openMenu();
  await expect(option("dark")).toHaveAttribute("aria-checked", "true");
  await expect(option("light")).toHaveAttribute("aria-checked", "false");
  await option("light").click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("the skip link moves focus to the content", async ({ page, account: _account }) => {
  // Asserts `document.activeElement`: without `tabIndex` on `#main`, Chromium
  // moves the focus starting point while focus stays on `<body>`.
  // The dashboard always has a focusable element inside `#main`.
  await page.goto(paths.fr.dashboard);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  await page.keyboard.press("Tab");
  const link = page.getByRole("link", { name: t("fr", "common.skipToContent"), exact: true });
  await expect(link).toBeFocused();

  await page.keyboard.press("Enter");
  const landed = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return { id: el?.id, isBody: el === document.body };
  });
  expect(landed.isBody).toBe(false);
  expect(landed.id).toBe("main");

  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("#main"))).toBe(true);
});

test("a chosen preset stays across a reload, painted by the server", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.preferences);
  const warm = page.getByRole("radio", { name: t("fr", "account.theme.presets.warm") });
  await warm.click();
  await expect(page.locator("html")).toHaveAttribute("data-preset", "warm");
  await page.reload();
  // The server's HTML carries it, so the first paint is in the preset.
  const html = await (await page.request.get(paths.fr.preferences)).text();
  expect(html).toMatch(/<html[^>]*data-preset="warm"/);
  await expect(page.locator("html")).toHaveAttribute("data-preset", "warm");
  await expect(warm).toBeChecked();
});

test("the Mac app is written the default theme, which its window reads, and a browser is not", async ({
  request,
}) => {
  const written = async (app: string) => {
    const headers = { "user-agent": `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${app}` };
    return (await request.get(paths.fr.login, { headers })).headers()["set-cookie"] ?? "";
  };
  expect(await written("Chrome/150.0.0.0 Safari/537.36")).not.toContain(PRESET_COOKIE);
  expect(await written("Boardy/0.1.0 Electron/40.0.0")).toContain(
    `${PRESET_COOKIE}=${DEFAULT_PRESET}`,
  );
  // Kept from then on, so a theme chosen later is never written over.
  expect(await written("Boardy/0.1.0 Electron/40.0.0")).not.toContain(PRESET_COOKIE);
});

test("a menu opens in the motion tokens' time and curve and leaves faster, and fades without moving when the system asks for less motion", async ({
  page,
  account: _account,
}) => {
  // View transition pseudo-elements hang off the root, where the reduced-motion
  // `*` rule of `globals.css` does not reach, so they are checked too: the
  // groups do not fly, the snapshots crossfade.
  await page.goto(paths.fr.dashboard);
  const trigger = page.getByRole("button", { name: `, ${t("fr", "common.nav.account")}` });
  const menu = page.getByRole("menu");

  await trigger.click();
  const entering = await menu.evaluate((element) => {
    const style = getComputedStyle(element);
    return `${style.animationDuration} ${style.animationTimingFunction}`;
  });
  expect(entering).toBe("0.24s cubic-bezier(0.23, 1, 0.32, 1)");
  // Read the instant Base UI marks it leaving, while its exit plays.
  const leaving = await menu.evaluate(
    (element) =>
      new Promise<string>((resolve) => {
        new MutationObserver(() => {
          if (!element.hasAttribute("data-ending-style")) return;
          const style = getComputedStyle(element);
          resolve(`${style.animationDuration} ${style.animationTimingFunction}`);
        }).observe(element, { attributes: true });
        element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      }),
  );
  expect(leaving).toBe("0.16s cubic-bezier(0.4, 0, 1, 1)");
  await expect(menu).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(paths.fr.profile);
  await page.getByRole("button", { name: t("fr", "account.deleteAccount") }).click();
  const dialog = page.getByRole("alertdialog");
  // A fade in the entrance's time, its zoom gone.
  expect(
    await dialog.evaluate((element) => {
      const style = getComputedStyle(element);
      return `${style.animationDuration} ${style.getPropertyValue("--tw-enter-scale")}`;
    }),
  ).toBe("0.24s 1");
  const transition = await page.evaluate(async () => {
    const view = document.startViewTransition(() => {});
    await view.ready;
    const root = document.documentElement;
    const read = `${getComputedStyle(root, "::view-transition-group(root)").animationDuration} ${getComputedStyle(root, "::view-transition-new(root)").animationName} ${getComputedStyle(root, "::view-transition").pointerEvents}`;
    await view.finished;
    return read;
  });
  expect(transition).toBe("0s screen-fade-in none");
});
