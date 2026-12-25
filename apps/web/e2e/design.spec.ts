import type { Locator, Page } from "@playwright/test";
import { BoardCanvas } from "./board-canvas";
import { expect, test } from "./fixtures";
import { expectScreenInBothThemes, t } from "./helpers";
import { seedDesign } from "./seed-screens";

type Seeded = Awaited<ReturnType<typeof seedDesign>>;

const d = (key: string, words: Record<string, string> = {}) =>
  Object.entries(words).reduce(
    (text, [name, word]) => text.replace(`{${name}}`, word),
    t("fr", `design.${key}`),
  );
const b = (key: string) => t("fr", `boards.board.${key}`);

/** The panel of a board's left side, on one of its tabs. */
async function panel(page: Page, { boardId }: Seeded, tab: string) {
  await page.goto(`/fr/tableaux/${boardId}`);
  const left = page.getByRole("region", { name: b("layers.panel") });
  const opener = page.getByRole("button", { name: b("layers.open"), exact: true });
  await expect(opener).toBeVisible();
  // Left open in one theme, it is found so in the next.
  if (!(await left.isVisible())) await opener.click();
  await left.getByRole("tab", { name: b(`layers.${tab}`) }).click();
  return left;
}

/** Each screen, opened as far as it goes. */
const SCREENS: Record<string, (page: Page, seeded: Seeded) => Promise<unknown>> = {
  "what a survey would change": async (page, { boardId }) => {
    await page.goto(`/fr/tableaux/${boardId}/releve`);
    await page.getByRole("button", { name: d("survey.effect.open") }).click();
    await expect(page.getByRole("dialog").getByRole("combobox")).toBeVisible();
  },
  "the survey": async (page, { boardId }) => {
    await page.goto(`/fr/tableaux/${boardId}/releve`);
    await expect(page.getByRole("button", { name: d("survey.effect.open") })).toBeEnabled();
  },
  "the components, one's original open": async (page, { boardId }) => {
    await page.goto(`/fr/tableaux/${boardId}/composants`);
    await page.getByRole("button", { name: d("component.original.edit") }).click();
    await expect(page.getByRole("textbox", { name: "parts/bouton.html" })).toBeVisible();
  },
  "the developer's view": async (page, { boardId, shop }) => {
    await page.goto(`/fr/tableaux/${boardId}/dev?screen=${shop}`);
    await expect(page.getByRole("article", { name: "Boutique" })).toBeVisible();
  },
  "a component's sheet beside the board": async (page, seeded) => {
    const left = await panel(page, seeded, "components");
    await left.getByRole("button", { name: /^Bouton, / }).click();
    const sheet = page.getByRole("region", { name: d("component.sheet", { name: "Bouton" }) });
    await expect(sheet.getByRole("combobox")).toBeVisible();
  },
  "a token open beside the board": async (page, seeded) => {
    const left = await panel(page, seeded, "tokens.title");
    await left.getByRole("button", { name: /^creme, / }).click();
    await expect(
      page.getByRole("textbox", { name: d("tokens.value", { name: "creme" }) }),
    ).toBeVisible();
  },
  "what an import of tokens would bring": async (page, seeded) => {
    const left = await panel(page, seeded, "tokens.title");
    await reachImport(page, left);
  },
};

/** A file for a Tailwind project: a token changed, one added in two themes, one refused. */
const THEME = `@theme { --creme: #fff4e0; --ciel: #3aa0ff; --logo: url(https://evil.test/a.png) }
.dark { --ciel: #0b3d6b }`;

/** The import's window, on what the file would do. */
async function reachImport(page: Page, left: Locator) {
  await left.getByRole("button", { name: d("tokens.import.open") }).click();
  const dialog = page.getByRole("dialog", { name: d("tokens.import.title") });
  await dialog
    .locator("input[type=file]")
    .setInputFiles({ name: "theme.css", mimeType: "text/css", buffer: Buffer.from(THEME) });
  await expect(dialog.getByRole("region", { name: d("tokens.import.plan") })).toBeVisible();
  return dialog;
}

for (const [name, reach] of Object.entries(SCREENS))
  test(`accessible in both themes: ${name}`, async ({ page, account }) => {
    const seeded = await seedDesign(page, account.organization?.id ?? "");
    await expectScreenInBothThemes(page, {
      reach: async () => {
        await reach(page, seeded);
      },
      // What a screen's own page holds is its author's; the canvas's are the engine's to reach.
      exclude: ["[data-board-layer=live]"],
    });
  });

test("DSG-24: a theme's file is shown, imported in one go, then taken back", async ({
  page,
  account,
}) => {
  const seeded = await seedDesign(page, account.organization?.id ?? "");
  const left = await panel(page, seeded, "tokens.title");
  const dialog = await reachImport(page, left);
  const plan = dialog.getByRole("region", { name: d("tokens.import.plan") });
  await expect(plan.getByText("ciel", { exact: true })).toBeVisible();
  await expect(plan.getByText(d("tokens.import.why.value"))).toBeVisible();
  const sky = left.getByRole("button", { name: /^ciel, #3aa0ff/ });
  await expect(sky).toHaveCount(0);

  await dialog.getByRole("button", { name: d("tokens.import.submit"), exact: true }).click();
  await expect(sky).toBeVisible();
  await expect(left.getByRole("button", { name: /^creme, #fff4e0/ })).toBeVisible();
  await expect(left.getByRole("button", { name: /^logo, / })).toHaveCount(0);

  await page
    .locator("[data-slot=toast]")
    .getByRole("button", { name: d("tokens.import.undo"), exact: true })
    .click();
  await expect(sky).toHaveCount(0);
  await expect(left.getByRole("button", { name: /^creme, #fff4e0/ })).toHaveCount(0);
});

test("BRD-61, DSG-13: a component set in one place then everywhere from the board's panel goes back with ⌘Z, and comes again", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { boardId, shop } = await seedDesign(page, organizationId);
  /** What the one use says, and what the component itself does where a use says nothing. */
  const settings = async () => {
    const answer = await page.request.get(`/api/v1/boards/${boardId}/components/bouton`, {
      headers: { "x-organization-id": organizationId },
    });
    const { html, uses } = (await answer.json()).data as {
      html: string;
      uses: { settings: Record<string, string> }[];
    };
    return [uses[0]?.settings.variante ?? null, /"default":\s*"(\w+)"/.exec(html)?.[1]];
  };
  const canvas = new BoardCanvas(page);
  await canvas.open(boardId, { screen: shop });
  await page.getByRole("button", { name: b("layers.open"), exact: true }).click();
  const use = page
    .frameLocator('[data-board-layer="live"] iframe[title="Boutique"]')
    .getByText("Choisir");
  await use.click({ timeout: 20_000 });
  const panel = page.getByRole("region", { name: b("element.panel") });
  const set = async (value: string) => {
    await panel.getByRole("combobox", { name: "Variante" }).click();
    await page.getByRole("option", { name: value }).click();
  };
  await set("discret");
  await expect.poll(settings).toEqual(["discret", "principal"]);
  await panel.getByRole("button", { name: /^Partout, / }).click();
  await set("discret");
  await expect.poll(settings).toEqual(["discret", "discret"]);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(settings).toEqual(["discret", "principal"]);
  await expect(panel.getByRole("combobox", { name: "Variante" })).toHaveText("principal");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(settings).toEqual([null, "principal"]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(settings).toEqual(["discret", "discret"]);
});

test("BRD-61, DSG-19: a token saved from the board's panel goes back with ⌘Z", async ({
  page,
  account,
}) => {
  const seeded = await seedDesign(page, account.organization?.id ?? "");
  const left = await panel(page, seeded, "tokens.title");
  await left.getByRole("button", { name: /^creme, / }).click();
  const value = page.getByRole("textbox", { name: d("tokens.value", { name: "creme" }) });
  await value.fill("#ffeedd");
  await value.press("Enter");
  await page.keyboard.press("Escape");
  await left.getByRole("button", { name: /^Enregistrer/ }).click();
  await expect(left.getByRole("button", { name: "creme, #ffeedd" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(left.getByRole("button", { name: "creme, #fbf1e6" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(left.getByRole("button", { name: "creme, #ffeedd" })).toBeVisible();
});
