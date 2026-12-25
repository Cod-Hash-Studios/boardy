import { BoardCanvas, drag, viewOf } from "./board-canvas";
import { expect, test } from "./fixtures";
import { apiWrite, expectAccessible, t } from "./helpers";
import { seedScreens } from "./seed-screens";

const label = (key: string) => t("fr", `boards.${key}`);

test("BRD-64: the page in small, opened beside the zoom, where the view is brought, dragged and moved by the arrows", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  await apiWrite(page, organizationId, `/api/v1/pages/${seeded.pageId}/changes`, {
    changes: [
      {
        op: "create",
        id: crypto.randomUUID(),
        kind: "zone",
        name: "Paiement",
        x: 9000,
        y: 0,
        w: 900,
        h: 844,
      },
    ],
  });
  const blank = await apiWrite(page, organizationId, `/api/v1/boards/${seeded.boardId}/pages`, {
    name: "Version 2",
    position: 1,
  });
  const canvas = new BoardCanvas(page);
  await canvas.open(seeded.boardId);
  const opener = page.getByRole("button", { name: label("minimap.title"), exact: true });
  const panel = page.getByRole("dialog", { name: label("minimap.title") });
  const map = panel.getByRole("application", { name: label("minimap.label") });
  const frame = map.locator("[data-minimap-view]");
  const boxOf = async (locator: typeof map) => {
    const box = await locator.boundingBox();
    if (!box) throw new Error("Nothing on the display");
    return box;
  };
  const middleOf = async (locator: typeof map) => {
    const { x, y, width, height } = await boxOf(locator);
    return { x: x + width / 2, y: y + height / 2 };
  };

  // At its true size, the view holds a small part of the page: here, its empty middle.
  await page.keyboard.press("Control+0");
  await expect(canvas.screenNamed("Accueil")).not.toBeInViewport();

  // Nothing of it is there until it is asked for; the keyboard is then on it.
  await expect(panel).toHaveCount(0);
  await opener.click();
  await expect(map).toBeFocused();
  await expectAccessible(page);

  // Brought where the map is pressed, the zoom as it was.
  const box = await boxOf(map);
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await expect(canvas.screenNamed("Accueil")).toBeInViewport();
  expect((await viewOf(page)).zoom).toBe(1);

  // Grabbed off its middle, it is dragged by as much as the pointer goes.
  const from = await middleOf(frame);
  await drag(page, [from.x + 4, from.y], [from.x + 104, from.y]);
  await expect.poll(async () => Math.round((await middleOf(frame)).x - from.x)).toBe(100);
  await expect(canvas.screenNamed("Accueil")).not.toBeInViewport();

  // By the arrows, what it then holds is said; Escape closes it and gives the keyboard back.
  await map.focus();
  const status = panel.getByRole("status");
  await page.keyboard.press("ArrowRight");
  await expect(status).toHaveText("Aucun écran en vue");
  for (let step = 0; step < 4; step++) await page.keyboard.press("Shift+ArrowLeft");
  await expect(status).toHaveText(/^(Un écran|2 écrans) en vue$/);
  await expect(canvas.screenNamed("Accueil")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(opener).toBeFocused();

  // Its button opens it and closes it.
  await opener.click();
  await expect(map).toBeFocused();
  await opener.click();
  await expect(panel).toHaveCount(0);
  await expect(opener).toHaveAttribute("aria-expanded", "false");

  // The palette has it too, and an empty page says so.
  await canvas.open(seeded.boardId, { page: blank.id });
  await expect(opener).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("mini");
  await page.keyboard.press("Enter");
  await expect(panel).toContainText(label("minimap.empty"));
});
