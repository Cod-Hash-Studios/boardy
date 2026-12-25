import { expect, test } from "./fixtures";
import { expectAccessible, paths, t } from "./helpers";

const FOLD = () => "[data-sidebar=header] [data-sidebar=trigger]";

test("the sidebar folds to its rail, whose control stays in view and unfolds it", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.dashboard);
  const sidebar = page.locator("[data-slot=sidebar][data-state]");
  const nav = page.getByRole("navigation", { name: t("fr", "common.nav.label") });
  await expect(sidebar).toHaveAttribute("data-state", "expanded");
  await expect(nav.getByText(t("fr", "projects.list"))).toBeVisible();
  const open = await sidebar.locator("[data-slot=sidebar-container]").boundingBox();
  // `ui/sidebar.tsx`: 17.5rem open, its icons' 3.75rem and the panel's two margins folded.
  expect(Math.round(open?.width ?? 0)).toBe(280);

  await page.locator(FOLD()).click();
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
  const rail = await sidebar.locator("[data-slot=sidebar-gap]").boundingBox();
  expect(Math.round(rail?.width ?? 0)).toBe(84);
  // Folded, a destination still names itself, in its tooltip.
  // The tooltip's module loads as the rail folds: the pointer comes again once it has.
  const create = nav.getByRole("button", { name: t("fr", "projects.newProject") });
  await expect(async () => {
    await page.mouse.move(800, 400);
    await create.hover();
    // Base UI's tooltip names its trigger and carries no role of its own.
    await expect(page.locator("[data-slot=tooltip-content]")).toHaveText(
      t("fr", "projects.newProject"),
      {
        timeout: 1000,
      },
    );
  }).toPass();

  // Folded, the mark, the control and the bell stack in one column, each always in view
  // (`app-sidebar.tsx`, `SidebarBrand`): the control shows with no pointer over the rail.
  const unfold = page.locator(FOLD());
  await page.mouse.move(800, 400);
  await expect(unfold).toHaveCSS("opacity", "1");
  await expectAccessible(page);

  await unfold.click();
  await expect(sidebar).toHaveAttribute("data-state", "expanded");
});

test("the keyboard folds it and unfolds it, Ctrl or Cmd and B", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.dashboard);
  const sidebar = page.locator("[data-slot=sidebar][data-state]");
  await page.keyboard.press("ControlOrMeta+b");
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
  // Tabbing onto the rail's control shows it, though no pointer is over the rail.
  await page.locator(FOLD()).focus();
  await expect(page.locator(FOLD())).toHaveCSS("opacity", "1");
  await page.keyboard.press("ControlOrMeta+b");
  await expect(sidebar).toHaveAttribute("data-state", "expanded");
});
