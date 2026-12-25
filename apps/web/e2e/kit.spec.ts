import type { Page } from "@playwright/test";
import { localizedPath } from "../src/i18n/paths";
import { PRESET_COOKIE, PRESETS } from "../src/lib/theme-preset";
import { expect, test } from "./fixtures";
import { applyTheme, expectAccessible, expectFitsPhone, t } from "./helpers";
import { PHONE } from "./viewports";

/**
 * The kit page: every primitive in
 * each of its states, audited by axe in both schemes and the four presets,
 * on a computer and on a phone, and with each popup open, since a popup's
 * pairs (an option's highlight, a dialog's field) only exist once it is; one
 * screen in one theme per test, the variations a loop above the tests. What
 * happy-dom cannot hold stands here: a tooltip on keyboard focus, a bottom
 * sheet dragged by a finger, a dialog's entrance cut by the system's setting.
 * Every page of the suite fails on a Content Security Policy report, the
 * styles' report-only nonce included (`fixtures.ts`).
 */

const KIT = localizedPath("fr", "/kit");
const THEMES = ["light", "dark"] as const;
const VIEWPORTS = { computer: null, phone: PHONE } as const;
const kit = (path: string) => t("fr", `kit.${path}`);

async function openKit(
  page: Page,
  preset: string,
  theme: (typeof THEMES)[number],
  baseURL: string | undefined,
) {
  await page.context().addCookies([{ name: PRESET_COOKIE, value: preset, url: baseURL ?? "" }]);
  await page.goto(KIT);
  await applyTheme(page, theme);
  await expect(page.locator("html")).toHaveAttribute("data-preset", preset);
  await expect(page.getByRole("heading", { level: 1, name: kit("title") })).toBeVisible();
}

for (const preset of PRESETS)
  for (const theme of THEMES)
    for (const [device, size] of Object.entries(VIEWPORTS))
      test(`the kit passes an accessibility audit in the ${preset} preset, ${theme} theme, on a ${device}`, async ({
        page,
        baseURL,
      }) => {
        if (size) await page.setViewportSize(size);
        await openKit(page, preset, theme, baseURL);
        await expectAccessible(page);
        if (size && theme === "light") await expectFitsPhone(page);
      });

/** Each popup, opened as a person opens it, and what it shows once open. */
const POPUPS: Record<string, (page: Page) => Promise<void>> = {
  "a select's list, an option highlighted": async (page) => {
    await page.getByRole("combobox", { name: kit("menu.status") }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("ArrowDown");
  },
  "a menu opened by the keyboard": async (page) => {
    await page.getByRole("button", { name: kit("menu.actions"), exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
  },
  "a dialog": async (page) => {
    await page.getByRole("button", { name: kit("overlay.dialog") }).click();
    await expect(page.getByRole("dialog", { name: kit("overlay.dialogTitle") })).toBeVisible();
  },
  "an alert dialog, its focus on Cancel": async (page) => {
    await page.getByRole("button", { name: kit("overlay.alert") }).click();
    const dialog = page.getByRole("alertdialog", { name: kit("overlay.alertTitle") });
    await expect(dialog.getByRole("button", { name: kit("button.secondary") })).toBeFocused();
  },
  "a column's filter and a pinned column scrolled under": async (page) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await page
      .getByRole("button", {
        name: t("fr", "common.table.columnOptions").replace("{name}", kit("table.title")),
      })
      .click();
    await page.getByRole("menuitem", { name: t("fr", "common.table.pinStart") }).click();
    const frame = page
      .locator("[data-slot=table-container]")
      .filter({ has: page.getByRole("table", { name: kit("table.label") }) });
    // Wider than its frame, the table scrolls in it, the title held at its start.
    await expect(frame).toHaveClass(/overflow-auto/);
    // Scrolled until a column starts at the pinned one's edge: a control cut in two by that
    // edge is a target the audit measures by what is left of it.
    await frame.evaluate((element) => {
      const headers = [...element.querySelectorAll<HTMLElement>("thead th")];
      const pinned = headers.filter((header) => header.dataset.pinned === "start").at(-1);
      // The second column after the pinned ones: the first then lies whole under them.
      const next = pinned ? headers[headers.indexOf(pinned) + 2] : undefined;
      if (!pinned || !next) return;
      const edge = pinned.getBoundingClientRect().right;
      element.scrollBy({ left: next.getBoundingClientRect().left - edge });
    });
    await expect
      .poll(() => frame.locator("th[data-pinned=start]").last().getAttribute("class"))
      .toContain("pinned-edge-start");
    // The filter is named by its column and the value it holds.
    await page
      .getByRole("button", {
        name: t("fr", "common.table.chip")
          .replace("{name}", kit("table.status"))
          .replace("{value}", t("fr", "common.table.anyValue")),
      })
      .click();
    await expect(page.getByRole("menuitemradio").first()).toBeVisible();
  },
  "a toast": async (page) => {
    await page.getByRole("button", { name: kit("feedback.toast") }).click();
    await expect(page.locator("[data-slot=toast]")).toBeVisible();
  },
};

for (const theme of THEMES)
  for (const [popup, open] of Object.entries(POPUPS))
    test(`the kit passes an accessibility audit with ${popup} open, in the ${theme} theme`, async ({
      page,
      baseURL,
    }) => {
      await openKit(page, "graphite", theme, baseURL);
      await open(page);
      await expectAccessible(page);
    });

test("a dialog and a menu give the focus back to what opened them", async ({ page, baseURL }) => {
  await openKit(page, "graphite", "light", baseURL);
  const actions = page.getByRole("button", { name: kit("menu.actions"), exact: true });
  await actions.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();

  const opener = page.getByRole("button", { name: kit("overlay.dialog") });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: kit("overlay.dialogTitle") });
  await expect(dialog.getByLabel(kit("field.name"))).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("a tooltip shows on keyboard focus and Escape hides it", async ({ page, baseURL }) => {
  await openKit(page, "graphite", "light", baseURL);
  const tooltip = page.locator("[data-slot=tooltip-content]");
  await page.getByRole("button", { name: kit("menu.actions"), exact: true }).focus();
  // The next stop in the tab order, reached by the keyboard: a focus-visible one.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: kit("menu.tooltip") })).toBeFocused();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
});

test("the tab indicator slides to the tab chosen", async ({ page, baseURL }) => {
  await openKit(page, "graphite", "light", baseURL);
  const indicator = page.locator("[data-slot=tabs-indicator]");
  // What shows of the bar, its clip's left inset, follows the tab chosen.
  const left = () =>
    indicator.evaluate((element) =>
      Number.parseFloat(
        /inset\(\S+ \S+ \S+ ([\d.]+)px/.exec(getComputedStyle(element).clipPath)?.[1] ?? "0",
      ),
    );
  const before = await left();
  await page.getByRole("tab", { name: kit("tabs.billing") }).click();
  await expect.poll(left).toBeGreaterThan(before);
  expect(await indicator.evaluate((element) => getComputedStyle(element).transitionProperty)).toBe(
    "clip-path",
  );
});

/**
 * A drag from `fromY` to `toY`, by the pointer events a finger sends (the
 * drawer reads pointer events, a touch's as a mouse's), in steps a few
 * milliseconds apart, as a hand moves.
 */
async function drag(page: Page, x: number, fromY: number, toY: number): Promise<void> {
  await page.mouse.move(x, fromY);
  await page.mouse.down();
  await page.mouse.move(x, toY, { steps: 12 });
  await page.mouse.up();
}

test("a bottom sheet on a phone returns from a short drag and leaves on a long one", async ({
  newContext,
}) => {
  const context = await newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(KIT);
  const trigger = page.getByRole("button", { name: kit("overlay.actionSheet") });
  await trigger.click();
  const sheet = page.getByRole("dialog", { name: kit("overlay.actionSheetTitle") });
  await expect(sheet).toBeVisible();

  // Measured once the sheet has risen: read during its entrance, the handle
  // stands lower than where the drags then find it.
  const handle = page.locator("[data-slot=bottom-sheet-handle]");
  let box = null as Awaited<ReturnType<typeof handle.boundingBox>>;
  await expect
    .poll(async () => {
      const before = await handle.boundingBox();
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
      box = await handle.boundingBox();
      return before !== null && box !== null && before.y === box.y;
    })
    .toBe(true);
  const settled = box as Awaited<ReturnType<typeof handle.boundingBox>>;
  if (!settled) throw new Error("the sheet's handle is not drawn");
  const x = settled.x + settled.width / 2;
  const y = settled.y + settled.height / 2;
  await drag(page, x, y, y + 24);
  await expect(sheet).toBeVisible();
  // To the screen's bottom edge, past a third of the sheet's height.
  await drag(page, x, y, PHONE.height - 4);
  await expect(sheet).toHaveCount(0);
});

test("a bottom sheet on a phone passes an accessibility audit open", async ({ newContext }) => {
  const context = await newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(KIT);
  await page.getByRole("button", { name: kit("overlay.actionSheet") }).click();
  await expect(page.getByRole("dialog", { name: kit("overlay.actionSheetTitle") })).toBeVisible();
  await expectAccessible(page);
});

test("a dialog enters on the motion tokens, and fades in place when the system asks for less motion", async ({
  page,
  baseURL,
}) => {
  await openKit(page, "graphite", "light", baseURL);
  const opener = page.getByRole("button", { name: kit("overlay.dialog") });
  const dialog = page.getByRole("dialog", { name: kit("overlay.dialogTitle") });
  await opener.click();
  expect(
    await dialog.evaluate((element) => {
      const style = getComputedStyle(element);
      return `${style.animationDuration} ${style.animationTimingFunction}`;
    }),
  ).toBe("0.24s cubic-bezier(0.23, 1, 0.32, 1)");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await opener.click();
  expect(
    await dialog.evaluate((element) => {
      const style = getComputedStyle(element);
      return `${style.animationDuration} ${style.getPropertyValue("--tw-enter-scale")}`;
    }),
  ).toBe("0.24s 1");
});

test("a table wider than its frame scrolls in it, its header held at the frame's top", async ({
  page,
  baseURL,
}) => {
  await openKit(page, "graphite", "light", baseURL);
  // Short enough for the dense rows of every preset to pass the frame's height.
  await page.setViewportSize({ width: 800, height: 240 });
  const table = page.getByRole("table", { name: kit("table.label") });
  const frame = page.locator("[data-slot=table-container]", { has: table });
  await expect(frame).toHaveClass(/overflow-auto/);
  await table.scrollIntoViewIfNeeded();
  await frame.evaluate((element) => element.scrollBy({ top: 120 }));
  const head = table.locator("thead");
  await expect
    .poll(async () => {
      const [around, bar] = await Promise.all([frame.boundingBox(), head.boundingBox()]);
      return Math.round((bar?.y ?? -1) - (around?.y ?? 0));
    })
    .toBe(0);
  await expect(head).toHaveAttribute("data-stuck", "true");
});
