import { sql } from "./db";
import { expect, test } from "./fixtures";
import { expectScreenInBothThemes, newBoard, t } from "./helpers";
import { folderOf, html, put } from "./seed-screens";

/** The number `playwright.config.ts` gives the API as `BOUNDS_PHONE`. */
const PHONE = "+41 00 000 00 00";

test("MEM-15: an agent fills the organization: its person is told whom to call, once, then at each refusal", async ({
  page,
  signUp,
}) => {
  test.slow();
  const account = await signUp({ name: "Camille", organization: "Studio Rivage" });
  const organizationId = account.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  const agent = await folderOf(page, organizationId, project.id);
  const write = (name: string) => `/api/v1/boards/${board.id}/screens/${name}.html`;
  const place = { pageId: board.page.id, x: 0, y: 0, w: 390, h: 844 };
  const first = await put(agent, write("accueil"), { html: html("Accueil"), ...place });
  // The others are rows of the first one's file: 4,998 writes would take an hour.
  await sql()`
    insert into screen (organization_id, board_id, page_id, title, path, file_key, file_sha256, size_bytes, x, y, w, h)
    select organization_id, board_id, page_id, 'filler', 'filler-' || n || '.html', file_key, file_sha256, 0, 0, 0, 390, 844
    from screen, generate_series(1, 4998) as n where id = ${first.id}`;

  await page.goto(`/fr/projets/${project.id}`);
  await expect(page.getByRole("link", { name: "Maquettes app" }).first()).toBeVisible();
  const told = page.getByRole("dialog", { name: t("fr", "screens.full.title") });
  await expect(told).toBeHidden();

  // The last place is taken by the agent, in another window: its person comes back to the tab.
  await put(agent, write("dernier"), { html: html("Dernier"), ...place });
  await expect(async () => {
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
    await expect(told).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await expect(told.getByText(/^5\s000 sur 5\s000$/)).toBeVisible();
  await expect(
    told.getByRole("link", { name: t("fr", "screens.full.call", { phone: PHONE }) }),
  ).toHaveAttribute("href", "tel:+41000000000");
  await page.keyboard.press("Escape");
  await expect(told).toBeHidden();

  // The agent's next one is refused, with the same number to give its person.
  const refused = await agent.fetch(write("de-trop"), {
    method: "PUT",
    data: { html: html("De trop"), ...place },
    headers: { "Idempotency-Key": crypto.randomUUID() },
  });
  expect(refused.status()).toBe(403);
  expect(JSON.stringify(await refused.json())).toContain(`call ${PHONE}`);

  // Told today, the person works on; a write of theirs refused says it again.
  await page.reload();
  await expect(page.getByRole("link", { name: "Maquettes app" }).first()).toBeVisible();
  await expect(told).toBeHidden();
  const duplicate = async () => {
    await page
      .getByRole("button", { name: t("fr", "boards.grid.actions", { name: "Maquettes app" }) })
      .first()
      .click();
    await page.getByRole("menuitem", { name: t("fr", "boards.grid.duplicate") }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: t("fr", "boards.grid.copy.submit") })
      .click();
    await expect(told).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
  };
  await expectScreenInBothThemes(page, { reach: duplicate });
  await agent.dispose();
});
