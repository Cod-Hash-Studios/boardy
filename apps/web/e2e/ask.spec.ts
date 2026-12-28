import { sql } from "./db";
import { expect, test } from "./fixtures";
import { expectAccessible, t } from "./helpers";
import { withLocalAgents } from "./local-agents";
import { HOME_IN_VIEW, openBoard, seedShop } from "./seed-shop";

const ask = (key: string, values?: Record<string, string>) =>
  t("en", `boards.board.ask.${key}`, values);
const library = (key: string) => t("en", `boards.board.library.${key}`);

test("BRD-75, BRD-76, ASK-01 to ASK-03: in the app, a sentence leaves with a reference, an image, an address and one tool", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const agent = await withLocalAgents(page);
  const shop = await seedShop(page, account.organization?.id ?? "");
  await openBoard(page, shop, HOME_IN_VIEW);
  const tools = page.getByRole("toolbar", { name: t("en", "boards.board.tools.label") });
  await tools.getByRole("button", { name: ask("open", { agent: "Claude Code" }) }).click();
  const field = page.getByRole("textbox", { name: ask("words") });
  await expect(field).toBeFocused();
  // The tools stay in hand under it.
  await expect(tools).toBeVisible();

  const plus = page.getByRole("button", { name: ask("plus.open") });
  await plus.click();
  const panel = page.getByRole("dialog", { name: ask("plus.open") });
  const search = panel.getByRole("searchbox");
  await expect(search).toBeFocused();
  await expect(panel.getByRole("button", { name: "github" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expectAccessible(page);
  await panel.getByRole("button", { name: "github" }).click();
  await search.fill("example.com/chairs");
  await search.press("Enter");
  await expect(panel).toBeHidden();

  await plus.click();
  const chooser = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: ask("plus.image"), exact: true }).click();
  await (await chooser).setFiles({
    name: "Kitchen.png",
    mimeType: "image/png",
    buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 40, height: 40 } }),
  });
  await expect(page.getByRole("button", { name: /Kitchen\.png/ })).toBeVisible();

  await plus.click();
  await panel.getByRole("button", { name: ask("plus.reference"), exact: true }).click();
  const wall = page.getByRole("region", { name: library("title"), exact: true });
  await wall.locator("[data-reference]").first().focus();
  await wall
    .getByRole("button", { name: library("take") })
    .first()
    .press("Enter");
  // On the board too: the image, then the reference and its credit.
  await expect
    .poll(
      async () =>
        (await sql()`select 1 from board_node where page_id = ${shop.pageId} and kind = 'object'`)
          .length,
    )
    .toBe(3);

  await field.fill("Give the coffee a real kitchen");
  await field.press("Enter");
  await expect.poll(() => agent.runs.length).toBe(1);
  const [run] = agent.runs;
  expect(run).toMatchObject({
    agent: "claude-code",
    boardId: shop.boardId,
    links: ["https://example.com/chairs"],
    tools: ["github"],
  });
  expect(run?.words).toMatch(/^Give the coffee a real kitchen\n/);
  expect(run?.words).toContain('"Kitchen.png"');
  expect(run?.words).toContain("references tool");

  await agent.tell(shop.boardId, [{ kind: "did", tool: "write", screens: ["accueil.html"] }]);
  await expect(page.getByText(ask("doingOn.drawing", { screen: "Accueil" }))).toBeVisible();
  await expect(page.getByRole("button", { name: ask("stop") })).toBeVisible();

  // BRD-77: the conversation, its thinking folded, then the field shut by its cross.
  await agent.tell(
    shop.boardId,
    [
      { kind: "said", text: "The kitchen first, then the cup.", thought: true },
      { kind: "did", tool: "write", screens: ["accueil.html"] },
      { kind: "said", text: "The coffee has its kitchen." },
      { kind: "ended", fault: null },
    ],
    false,
  );
  await page.getByRole("button", { name: ask("talk.show") }).click();
  const talk = page.getByRole("log", { name: ask("talk.title") });
  await expect(talk.getByText("Give the coffee a real kitchen", { exact: true })).toBeVisible();
  await expect(talk.getByText("The coffee has its kitchen.")).toBeVisible();
  await expect(talk.getByText("The kitchen first, then the cup.")).toBeHidden();
  await talk.getByText(/^Drew 1 screen$/).click();
  await expect(talk.getByText("The kitchen first, then the cup.")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: ask("close"), exact: true }).click();
  await expect(field).toBeHidden();
});

test("BRD-78: hosted and not plugged in yet, the mark opens what plugs it in, then the field", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  await withLocalAgents(page, { hosted: true });
  const shop = await seedShop(page, account.organization?.id ?? "");
  await openBoard(page, shop, HOME_IN_VIEW);
  await page.getByRole("button", { name: ask("plug.open") }).click();
  const plate = page.getByRole("region", { name: ask("plug.title") });
  await expect(plate).toBeVisible();
  await expectAccessible(page);
  // The provider's page opens in a tab of its own, which this run never reads.
  const opened = page.waitForEvent("popup");
  await plate.getByRole("button", { name: t("en", "hosted.open") }).click();
  await (await opened).close();
  await plate.getByRole("textbox", { name: t("en", "hosted.code") }).fill("good#1");
  await plate.getByRole("button", { name: t("en", "hosted.plug") }).click();
  await expect(page.getByRole("textbox", { name: ask("words") })).toBeVisible();
});

test("BRD-75: in a browser, nothing offers an agent of the machine", async ({ page, account }) => {
  test.setTimeout(120_000);
  const shop = await seedShop(page, account.organization?.id ?? "");
  await openBoard(page, shop, HOME_IN_VIEW);
  await expect(page.getByRole("button", { name: library("title"), exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Ask / })).toHaveCount(0);
});
