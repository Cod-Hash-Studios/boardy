import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { apiWrite, expectFitsPhone, expectScreenInBothThemes, t } from "./helpers";
import { seedDesign, seedScreens } from "./seed-screens";
import { PHONE } from "./viewports";

const c = (key: string) => t("fr", `proposals.client.${key}`);

test("PRP-20: a client with no account picks a proposal on their phone and says why, and whoever asked reads it on the board", async ({
  page,
  account,
  newContext,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const { agent, boardId, home } = await seedScreens(page, organizationId);
  const written = async (path: string, method: "POST" | "PUT", name: string, title: string) => {
    const answer = await agent.fetch(path, {
      method,
      data: {
        ...(method === "POST" ? { screen: "accueil.html" } : {}),
        name,
        content: [{ element: "h1", text: title }],
      },
      headers:
        method === "POST" ? { "Idempotency-Key": crypto.randomUUID() } : { "If-Match": '"1"' },
    });
    expect(answer.ok(), `${method} ${path}: ${answer.status()} ${await answer.text()}`).toBe(true);
    return (await answer.json()).data as { id: string };
  };
  const proposals = `/api/v1/boards/${boardId}/proposals`;
  await written(proposals, "POST", "Le matin", "Bonjour");
  const evening = await written(proposals, "POST", "Le soir", "Bonsoir");
  const { token } = await apiWrite(
    page,
    organizationId,
    `/api/v1/boards/${boardId}/proposal-links`,
    {
      name: "Hélène Marchand",
      places: [home],
      days: 7,
    },
  );

  const client = await (await newContext({ viewport: PHONE })).newPage();
  await client.goto(`/fr/avis/${token}`);
  await expect(client.frameLocator("iframe").nth(1).getByText("Bonsoir")).toBeVisible();
  const send = client.getByRole("button", { name: c("send") });
  await expect(send).toBeHidden();
  await client.getByRole("radio", { name: "Le soir" }).click();
  await expect(client.getByRole("radio", { name: "Le soir" })).toBeChecked();
  await expectFitsPhone(client);
  await client.getByLabel(c("why")).fill("Plus chaleureux");
  await send.click();
  await expect(client.getByText(c("sent"))).toBeVisible();
  await expectScreenInBothThemes(client);

  await page.goto(`/fr/tableaux/${boardId}`);
  await page.getByRole("button", { name: t("fr", "proposals.board.list") }).click();
  await expect(page.getByText(/Hélène Marchand.*Plus chaleureux/)).toBeVisible();

  // Written again since, it is told, and asked of them once more.
  await written(`/api/v1/proposals/${evening.id}`, "PUT", "Le soir", "Bonne nuit");
  await client.goto(`/fr/avis/${token}`);
  await expect(client.getByText(c("changed"))).toBeVisible();
  await client.getByRole("button", { name: c("sendAgain") }).click();
  await expect(client.getByText(c("sent"))).toBeVisible();
  await expect(client.getByText(c("changed"))).toBeHidden();
});

const p = (key: string) => t("fr", `proposals.${key}`);

/** The board's proposals open in their panel, the shop's compared in the dialog. */
async function compared(page: Page, boardId: string) {
  await page.goto(`/fr/tableaux/${boardId}`);
  await page.getByRole("button", { name: p("board.list") }).click();
  const panel = page.getByRole("region", { name: p("board.list") });
  await panel.getByRole("button", { name: p("board.compare") }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.frameLocator("iframe").nth(1).getByText("Trois cafés")).toBeVisible();
  return dialog;
}

/** Each view of the proposals, opened as far as it goes. */
const VIEWS: Record<string, (page: Page, boardId: string) => Promise<unknown>> = {
  "side by side, one about to be kept": async (page, boardId) => {
    const dialog = await compared(page, boardId);
    await dialog.getByRole("button", { name: /^Garder B/ }).click();
    await expect(page.getByLabel(p("decide.why"))).toBeVisible();
  },
  "their differences": async (page, boardId) => {
    const dialog = await compared(page, boardId);
    await dialog.getByRole("tab", { name: p("compare.differences") }).click();
    await expect(dialog.getByRole("region", { name: p("compare.title") })).toBeVisible();
  },
  "a mix of them": async (page, boardId) => {
    const dialog = await compared(page, boardId);
    await dialog.getByRole("tab", { name: p("compare.mix") }).click();
    await expect(dialog.getByRole("button", { name: p("mix.keep") })).toBeVisible();
  },
  "the decisions": async (page, boardId) => {
    await page.goto(`/fr/tableaux/${boardId}`);
    await page.getByRole("button", { name: p("board.list") }).click();
    await page.getByRole("button", { name: p("board.decisions") }).click();
    await expect(page.getByRole("dialog").getByLabel(p("journal.newRule"))).toBeVisible();
  },
};

for (const [name, reach] of Object.entries(VIEWS))
  test(`accessible in both themes: ${name}`, async ({ page, account }) => {
    const { boardId } = await seedDesign(page, account.organization?.id ?? "");
    await expectScreenInBothThemes(page, {
      reach: async () => {
        await reach(page, boardId);
      },
      // A proposal's own page is its author's; the canvas's are the engine's to reach.
      exclude: ["[data-board-layer=live]"],
    });
  });

test("PRP-14: with the keyboard alone, a person compares two proposals, asks a client, then keeps one", async ({
  page,
  account,
}) => {
  const { boardId } = await seedDesign(page, account.organization?.id ?? "");
  await page.goto(`/fr/tableaux/${boardId}`);
  /** Tabs to what is called so, within what a person would put up with. */
  const reach = async (
    name: string | RegExp,
    role: Parameters<Page["getByRole"]>[0] = "button",
  ) => {
    const target = page.getByRole(role, { name }).first();
    await expect(target).toBeVisible();
    for (let step = 0; step < 45; step++) {
      if (await target.evaluate((node) => node === document.activeElement)) return target;
      await page.keyboard.press("Tab");
    }
    throw new Error(`no way to ${name} by the Tab key`);
  };
  const press = async (name: string | RegExp, key = "Enter") => {
    await reach(name);
    await page.keyboard.press(key);
  };
  await press(new RegExp(`^${p("board.list")}`));
  await press(p("board.compare"));
  await expect(page.getByRole("dialog")).toBeVisible();
  await press(p("links.ask"));
  await reach(p("links.client"), "textbox");
  await page.keyboard.type("Hélène");
  await page.keyboard.press("Enter");
  // What is told this once has the focus, and says so.
  const address = page.getByRole("textbox", { name: p("links.address") });
  await expect(address).toBeFocused();
  await expect(address).toHaveAccessibleDescription(p("links.once"));
  await press(p("links.another"));
  await expect(page.getByRole("textbox", { name: p("links.client") })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: p("links.ask") }).last()).toBeFocused();
  await press(/^Garder B/);
  await reach(p("decide.why"), "textbox");
  await page.keyboard.type("Plus calme");
  await press(/^Garder$/);
  await expect(page.getByText(p("decide.kept").replace("{letter}", "B"))).toBeVisible();
  // The proposals of that place are gone with the button pressed: the focus stays on the page.
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator("body")).not.toBeFocused();
});
