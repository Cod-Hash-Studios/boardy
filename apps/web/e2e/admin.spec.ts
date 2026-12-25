import { DEMO_PEOPLE } from "../src/modules/auth/demo-people";
import { expect, test } from "./fixtures";
import { paths, t } from "./helpers";
import { PHONE } from "./viewports";

test("the platform admin area lists users and is hidden from non-admins", async ({
  page,
  signUp,
  newContext,
}) => {
  const otherContext = await newContext();
  const member = await signUp({ name: "Ordinary Member" }, otherContext);
  await signUp({ name: "Operator", admin: true });

  await page.goto(paths.fr.admin);
  await expect(page.getByRole("heading", { name: t("fr", "users.title") })).toBeVisible();
  // Searched: the list is paginated and shared with other tests' accounts.
  await page.getByRole("searchbox", { name: t("fr", "users.searchLabel") }).fill(member.email);
  // The hidden phone cards hold the same rows.
  await expect(page.getByRole("table").getByText(member.email)).toBeVisible();

  const other = await otherContext.newPage();
  // `notFound()` thrown from a layout leaves the status 200, so each admin
  // page calls `requirePlatformAdminPage()` to set the 404.
  const denied = await other.goto(paths.fr.admin);
  expect(denied?.status()).toBe(404);
  await expect(other.getByRole("heading", { name: t("fr", "common.notFoundTitle") })).toBeVisible();
  const res = await other.request.get("/api/auth/admin/list-users?limit=10");
  expect([401, 403]).toContain(res.status());
});

const personMenu = (page: import("@playwright/test").Page) =>
  page.getByRole("button", { name: new RegExp(`, ${t("fr", "common.nav.account")}$`) });

test("a platform admin goes into the operator area from the person's menu, folded or on a phone, and back to the app", async ({
  page,
  signUp,
  newContext,
}) => {
  // Shaped as the demo world's platform admin, whose seeded address the suite's own database lacks.
  await signUp({ name: DEMO_PEOPLE.platformAdmin.name, admin: true });
  const admin = page.getByRole("menuitem", { name: t("fr", "common.nav.admin") });

  await page.goto(paths.fr.dashboard);
  await page.keyboard.press("ControlOrMeta+b");
  await expect(page.locator("[data-slot=sidebar][data-state]")).toHaveAttribute(
    "data-state",
    "collapsed",
  );
  await personMenu(page).click();
  await admin.click();
  await expect(page).toHaveURL(new RegExp(`${paths.fr.admin}$`));
  // Back by the sidebar's first line: the operator area shows its own entries alone.
  await page.getByRole("link", { name: t("fr", "common.nav.backToApp") }).click();
  await expect(page).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));

  await page.setViewportSize(PHONE);
  await page.getByRole("button", { name: t("fr", "common.ui.toggleSidebar") }).click();
  await personMenu(page).click();
  await expect(admin).toBeVisible();

  const other = await (await newContext()).newPage();
  await signUp({ name: DEMO_PEOPLE.owner.name }, other.context());
  await other.goto(paths.fr.dashboard);
  await personMenu(other).click();
  await expect(other.getByRole("menuitem", { name: t("fr", "common.nav.settings") })).toBeVisible();
  await expect(other.getByRole("menuitem", { name: t("fr", "common.nav.admin") })).toHaveCount(0);
});
