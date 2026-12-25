import { expect, test } from "./fixtures";
import { paths, t } from "./helpers";

test("PRJ-01, PRJ-02: an empty home makes a first project, which the home opens from then on", async ({
  page,
  account,
}) => {
  void account;
  await page.goto(paths.fr.dashboard);
  // One action, no dialog: the name, then Enter.
  const name = page.getByRole("main").getByLabel(t("fr", "projects.first.nameLabel"));
  await name.fill("Pomelo");
  await name.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Pomelo" })).toBeVisible();
  await expect(page).toHaveURL(/\/fr\/projets\//);
  // The sidebar marks the project open (`HOME · Project · Main`).
  await expect(page.getByRole("link", { name: /Pomelo/ })).toHaveAttribute("aria-current", "page");

  // The home, loaded again, opens the project in one load: the server redirects before it draws
  // anything, or the project's skeleton would show twice, the home's then the project's own.
  const home = await page.request.get(paths.fr.dashboard, { maxRedirects: 0 });
  expect(home.status()).toBe(307);
  expect(home.headers().location).toMatch(/\/fr\/projets\//);
  // The project, its boards and the sidebar's list come drawn in that one load.
  const drawn = await (await page.request.get(paths.fr.dashboard)).text();
  const shown = drawn.slice(0, drawn.indexOf("<script", drawn.indexOf('id="main"')));
  expect(shown).toMatch(/<h1[^>]*>(?:<[^>]+>)*Pomelo</);
  expect(shown).not.toContain('data-slot="skeleton"');
  await page.goto(paths.fr.dashboard);
  await expect(page).toHaveURL(/\/fr\/projets\//);
  await expect(page.getByRole("heading", { level: 1, name: "Pomelo" })).toBeVisible();
});
