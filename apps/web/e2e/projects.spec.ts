import { expect, test } from "./fixtures";
import { paths, t } from "./helpers";

test("PRJ-01, STA-28: an empty home makes a first project, which the sidebar holds from then on", async ({
  page,
  account,
}) => {
  void account;
  await page.goto(paths.en.dashboard);
  // One action, no dialog: the name, then Enter.
  await page.getByRole("button", { name: t("en", "projects.first.open") }).click();
  const name = page.getByRole("main").getByLabel(t("en", "projects.first.nameLabel"));
  await name.fill("Pomelo");
  await name.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Pomelo" })).toBeVisible();
  await expect(page).toHaveURL(/\/projects\//);
  // The sidebar marks the project open (`HOME · Project · Main`).
  await expect(page.getByRole("link", { name: /Pomelo/ })).toHaveAttribute("aria-current", "page");

  // The home, loaded again, asks what to make, with no first project left to name: drawn in one
  // load, the sidebar's list with it.
  const home = await page.request.get(paths.en.dashboard, { maxRedirects: 0 });
  expect(home.status()).toBe(200);
  const drawn = await home.text();
  const shown = drawn.slice(0, drawn.indexOf("<script", drawn.indexOf('id="main"')));
  expect(shown).toContain(t("en", "start.arrival.title"));
  expect(shown).toContain("Pomelo");
  expect(shown).not.toContain('data-slot="skeleton"');
  await page.goto(paths.en.dashboard);
  await expect(name).toHaveCount(0);
  await page.getByRole("link", { name: /Pomelo/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pomelo" })).toBeVisible();
});
