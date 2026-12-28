import { BoardCanvas } from "./board-canvas";
import { expect, test } from "./fixtures";
import { apiWrite, expectAccessible, t } from "./helpers";
import { html, put, seedScreens } from "./seed-screens";

const label = (key: string) => t("en", `boards.${key}`);

test("BRD-63: a word typed in the palette goes to a screen, a section, a page or another board, or takes a tool, the keyboard wherever it was", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const { boardId, projectId } = seeded;
  await apiWrite(page, organizationId, `/api/v1/pages/${seeded.pageId}/changes`, {
    changes: [
      {
        op: "create",
        id: crypto.randomUUID(),
        kind: "zone",
        name: "Paiement",
        x: 4000,
        y: 3000,
        w: 900,
        h: 700,
      },
    ],
  });
  const second = await apiWrite(page, organizationId, `/api/v1/boards/${boardId}/pages`, {
    name: "Version 2",
    position: 1,
  });
  const settings = await put(seeded.agent, `/api/v1/boards/${boardId}/screens/reglages.html`, {
    html: html("Réglages"),
    title: "Réglages",
    pageId: second.id,
    x: 0,
    y: 0,
    w: 390,
    h: 844,
  });
  const other = await apiWrite(page, organizationId, `/api/v1/projects/${projectId}/boards`, {
    name: "Site vitrine",
  });

  const canvas = new BoardCanvas(page);
  await canvas.open(boardId);
  const palette = page.getByRole("dialog", { name: label("palette.title") });
  const field = palette.getByRole("combobox");
  const chosen = palette.locator("[role=option][data-highlighted]");
  /** Asked for by its keys, typed in at once, and what is on the best answer. */
  const find = async (words: string, answer: string | RegExp) => {
    await page.keyboard.press("Control+k");
    await expect(field).toBeFocused();
    await page.keyboard.type(words);
    await expect(chosen).toHaveText(answer);
  };
  /** How far a screen stands from the middle of the window, across. */
  const offCentre = async (title: string) => {
    const box = await canvas.screenNamed(title).boundingBox();
    return box ? Math.abs(box.x + box.width / 2 - 640) : null;
  };

  // A screen: Enter selects it and has it in the middle of the view.
  await find("pani", "Panier");
  await expectAccessible(page);
  await page.keyboard.press("Enter");
  await expect(palette).toHaveCount(0);
  await expect
    .poll(() => offCentre("Panier"), { message: "the screen is in the middle of the view" })
    .toBeLessThan(10);
  const actions = page.getByRole("region", { name: label("board.screenActions.label") });
  await expect(actions).toBeVisible();

  // A section, out of view until then: the screens leave it.
  await find("paie", "Paiement");
  await page.keyboard.press("Enter");
  await expect(actions).toHaveCount(0);
  await expect(canvas.screenNamed("Panier")).not.toBeInViewport();

  // An act names its key, and does as its button.
  await find("rect", `${label("board.tools.rectangle")}R`);
  await page.keyboard.press("Enter");
  const tool = page.getByRole("button", { name: label("board.tools.rectangle"), exact: true });
  await expect(tool).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("v");
  await expect(tool).toHaveAttribute("aria-pressed", "false");

  // From a field, which has the keyboard back once nothing was chosen.
  await page.getByRole("button", { name: label("board.layers.open") }).click();
  await find("panier", "Panier");
  await page.keyboard.press("Enter");
  const search = page.getByRole("searchbox", { name: label("board.layers.search") });
  await search.fill("Cont");
  await page.keyboard.press("Control+k");
  await expect(field).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(palette).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Cont");
  await search.fill("");

  // From a screen's page, an element of it pressed: it has the keyboard back too.
  const inside = page.frameLocator('iframe[title="Panier"]');
  const box = await inside.locator("h1").boundingBox();
  if (!box) throw new Error("no page");
  await page.mouse.move(box.x + 20, box.y + 10);
  // The page was told the pointer is its own: pressed before, it would not take the press.
  await expect(inside.locator('[data-boardy="veil"]')).toBeVisible();
  await page.mouse.click(box.x + 20, box.y + 10);
  await expect(actions).toHaveCount(0);
  const holder = () => page.evaluate(() => document.activeElement?.tagName);
  await expect.poll(holder).toBe("IFRAME");
  await page.keyboard.press("Control+k");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect.poll(holder).toBe("IFRAME");

  // Another page's screen, an accent left out, told apart by its page.
  await find("reglages version", "RéglagesVersion 2");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`page=${second.id}.*screen=${settings.id}`));
  await expect(canvas.screenNamed("Réglages")).toBeAttached();

  // A page.
  await find("page 1", "Page 1");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`page=${seeded.pageId}`));
  await expect(canvas.screenNamed("Panier")).toBeAttached();

  // Another board, the palette opened from the menu's preferences.
  await page.getByRole("button", { name: label("board.menu") }).click();
  await page.getByRole("button", { name: label("menu.preferences") }).click();
  await page.getByRole("button", { name: label("palette.title") }).click();
  await expect(field).toBeFocused();
  await field.fill("vitrine");
  await palette.getByRole("option", { name: "Site vitrine" }).click();
  await expect(page).toHaveURL(new RegExp(`${other.id}$`));
});
