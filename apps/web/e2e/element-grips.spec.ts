import type { Locator } from "@playwright/test";
import { BoardCanvas } from "./board-canvas";
import { expect, test } from "./fixtures";
import { seedScreens } from "./seed-screens";

test("BRD-67: the padding, the gap and the corners of an element are set by its handles on the board, and undone", async ({
  page,
  account,
  browserName,
}) => {
  test.skip(browserName === "firefox", "it rounds where the hand is, a pixel off what is pulled");
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  await seeded.write(
    "carte.html",
    "Carte",
    1000,
    undefined,
    `<style>body{margin:0;padding:24px;font:16px/1.5 sans-serif;background:#fff}#carte{display:flex;gap:16px;padding:20px 24px;border-radius:12px;background:#eadfce}#carte div{flex:1;height:120px;background:#c9b79c}</style><section id="carte"><div></div><div></div></section><p id="mot">Un mot</p>`,
  );
  const canvas = new BoardCanvas(page);
  await canvas.open(seeded.boardId);
  const inside = page.frameLocator('[data-board-layer="live"] iframe[title="Carte"]');
  const card = inside.locator("#carte");
  await expect(card).toBeVisible({ timeout: 20_000 });
  const grips = page.locator('[data-board-layer="grips"]');
  const grip = (is: string) => grips.locator(`[data-grip="${is}"]`);
  const middle = async (target: Locator) => {
    const box = await target.boundingBox();
    if (!box) throw new Error("no box");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, w: box.width };
  };
  const { x, y, w } = await middle(card);
  const zoom = w / (await card.evaluate((el: HTMLElement) => el.offsetWidth));
  /** The page's own pixels, as the hand goes. */
  const pull = async (target: Locator, right: number, down: number, keys: string[] = []) => {
    const from = await middle(target);
    await page.mouse.move(from.x, from.y, { steps: 3 });
    await page.mouse.down();
    for (const key of keys) await page.keyboard.down(key);
    await page.mouse.move(from.x + right * zoom, from.y + down * zoom, { steps: 6 });
  };
  const letGo = async (keys: string[] = []) => {
    await page.mouse.up();
    for (const key of keys) await page.keyboard.up(key);
  };
  const file = async () => {
    const answer = await page.request.get(`/api/v1/boards/${seeded.boardId}/screens/carte.html`, {
      headers: { "x-organization-id": organizationId },
    });
    const { html, sha256 } = (await answer.json()).data as { html: string; sha256: string };
    return { card: /<section[^>]*id="carte"[^>]*>/.exec(html)?.[0] ?? "", sha256 };
  };
  /** Written, its page shown in that version, and the card selected in it as before. */
  const written = async (...values: string[]) => {
    await expect(async () => {
      const { card, sha256 } = await file();
      for (const value of values) expect(card).toContain(value);
      await expect(inside.locator(`[data-sha="${sha256}"]`)).toBeAttached({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await expect(grips.locator("[data-grip]")).toHaveCount(9);
  };
  const looks = (property: string) =>
    card.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);

  // Nothing is laid over an element only pointed at; selected, its handles show under the pointer.
  await page.mouse.move(x - w / 2 + 12 * zoom, y, { steps: 3 });
  await expect(page.locator('[data-boardy="hover"]')).toBeVisible();
  await expect(grips.locator("[data-grip]")).toHaveCount(0);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('[data-boardy="selection"]')).toBeVisible();
  await page.mouse.move(x - w / 2 + 14 * zoom, y + 20);
  await expect(grip("padding-left")).toBeVisible();
  await expect(grips.locator("[data-grip]")).toHaveCount(9);

  // Seen at once on the page, its value beside the hand, and written once it is let go.
  await pull(grip("padding-left"), 16, 0);
  await expect.poll(() => looks("padding-left")).toBe("40px");
  await expect(grips.locator("[data-grip-value]")).toHaveText("40");
  expect((await file()).card).not.toContain("40px");
  await letGo();
  await written("padding-left:40px");
  expect(await looks("padding-right")).toBe("24px");

  // The gap, then the corners, then a side with the one it faces.
  await pull(grip("column-gap"), 8, 0);
  await letGo();
  await written("gap:24px");
  await pull(grip("border-radius").first(), 12, 12);
  await letGo();
  await written("border-radius:24px");
  await pull(grip("padding-top"), 0, 10, ["Alt"]);
  await letGo(["Alt"]);
  await written("padding-top:30px", "padding-bottom:30px");

  // Given up by Escape, the page is as its file says, and the element still selected.
  await pull(grip("padding-right"), -20, 0);
  await expect.poll(() => looks("padding-right")).toBe("44px");
  await page.keyboard.press("Escape");
  await expect.poll(() => looks("padding-right")).toBe("24px");
  await letGo();
  await expect(grip("padding-right")).toBeVisible();

  // One step taken back is one handle let go.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => looks("padding-top")).toBe("20px");
  expect(await looks("border-top-left-radius")).toBe("24px");

  // Words with no space nor ground of their own have none; the card's go with the selection.
  const words = await middle(inside.locator("#mot"));
  await page.mouse.click(words.x - words.w / 2 + 8, words.y);
  await page.mouse.move(words.x - words.w / 2 + 12, words.y);
  await expect(page.locator('[data-boardy="size"]')).toContainText("342 × 24");
  await expect(grips.locator("[data-grip]")).toHaveCount(0);
});
