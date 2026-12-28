import { expect, test } from "./fixtures";
import { expectScreenInBothThemes, t } from "./helpers";
import { seedScreens } from "./seed-screens";

test("BRD-70, BRD-71, PRO-21: a section published from the share sheet is played by a visitor with no account, and by nobody once cut", async ({
  page,
  account,
  newContext,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  await seeded.write("aide.html", "Aide", 6000);
  const [zone, section] = [crypto.randomUUID(), crypto.randomUUID()];
  const place = { x: -100, y: -100, w: 1200, h: 1200 };
  const arranged = await page.request.post(`/api/v1/pages/${seeded.pageId}/changes`, {
    data: {
      changes: [
        { op: "create", id: zone, kind: "zone", ...place },
        { op: "create", id: section, kind: "section", parentId: zone, name: "Achat", ...place },
        { op: "reparentScreen", id: seeded.home, parentId: section, x: 100, y: 100 },
        { op: "reparentScreen", id: seeded.cart, parentId: section, x: 600, y: 100 },
      ],
    },
    headers: {
      origin: new URL(page.url()).origin,
      "x-organization-id": organizationId,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect((await arranged.json()).data).toMatchObject({ applied: 4, skipped: [] });

  await canvas.open(seeded.boardId);
  const share = page.getByRole("button", { name: t("en", "boards.board.share"), exact: true });
  await share.click();
  await expect(page.getByText(t("en", "boards.publications.empty"))).toBeVisible();
  await page.getByRole("button", { name: t("en", "boards.publications.publish") }).click();
  await page.getByLabel(t("en", "boards.publications.form.name")).fill("Parcours d'achat");
  await page.getByLabel(t("en", "boards.publications.form.what")).click();
  await page.getByRole("option", { name: "Achat" }).click();
  await page
    .getByRole("button", { name: t("en", "boards.publications.form.submit"), exact: true })
    .click();
  const opened = page.getByRole("link", {
    name: t("en", "boards.publications.open", { name: "Parcours d'achat" }),
  });
  await expect(opened).toBeVisible();
  const address = (await opened.getAttribute("href")) ?? "";
  expect(address).toMatch(/^\/p\/[\w-]{32}$/);
  // Each theme loads the page again, which closes the sheet.
  const shareAgain = async () => {
    await share.click();
    await expect(opened).toBeVisible();
  };
  const computer = page.viewportSize();
  // What a screen's own page holds is its author's; the canvas's are the engine's to reach.
  await expectScreenInBothThemes(page, { reach: shareAgain, exclude: ["[data-board-layer=live]"] });
  if (computer) await page.setViewportSize(computer);
  await page.reload();
  await shareAgain();

  // Signed out: the section's two screens, a link followed, and nothing of the board.
  const visitor = await (await newContext()).newPage();
  expect((await visitor.goto(address))?.status()).toBe(200);
  await expect(visitor).toHaveTitle(/Parcours d'achat/);
  await visitor.frameLocator('iframe[title="Accueil"]').locator("#next").click();
  await expect(visitor.locator('iframe[title="Panier"]')).toBeVisible();
  await expect(visitor.getByRole("link", { name: t("en", "boards.play.back") })).toHaveCount(0);
  for (const role of ["link", "button"] as const)
    for (const name of ["boards.play.comment", "boards.play.versions.label"])
      await expect(visitor.getByRole(role, { name: t("en", name) })).toHaveCount(0);
  const source = await visitor.content();
  // By their ids: the interface's own words, sent with the page, hold names given as examples.
  for (const kept of [organizationId, seeded.boardId, seeded.pageId])
    expect(source).not.toContain(kept);

  // Cut, the address answers no one.
  await page
    .getByRole("button", { name: t("en", "common.table.actionsFor", { name: "Parcours d'achat" }) })
    .click();
  await page.getByRole("menuitem", { name: t("en", "boards.publications.cut.action") }).click();
  await page
    .getByRole("button", { name: t("en", "boards.publications.cut.confirm"), exact: true })
    .click();
  await expect(page.getByText(t("en", "boards.publications.empty"))).toBeVisible();
  expect((await visitor.goto(address))?.status()).toBe(404);
});
