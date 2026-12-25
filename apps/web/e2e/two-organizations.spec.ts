import type { BrowserContext, Page } from "@playwright/test";
import { localizedPath } from "../src/i18n/paths";
import { readInvitationId } from "./db";
import { type Account, type AccountOptions, expect, test } from "./fixtures";
import { apiWrite, expectScreenInBothThemes, paths, t, writeScreen } from "./helpers";

/**
 * MEM-09 to MEM-14: one person in two organizations, « Acme » and « Beta », the session holding Acme
 * throughout: what a tab shows is its address's.
 */

const SCREEN = { x: 0, y: 0, w: 390, h: 844 };

interface Place {
  organizationId: string;
  organization: string;
  projectId: string;
  boardId: string;
  pageId: string;
  board: string;
}

async function auth(page: Page, path: string, data: unknown) {
  const origin = new URL(page.url()).origin;
  const answer = await page.request.post(`/api/auth/organization/${path}`, {
    data,
    headers: { origin },
  });
  expect(answer.status(), `${path}: ${await answer.text()}`).toBe(200);
  return answer.json();
}

/** A project of an organization with one board, both named after it. */
async function furnish(page: Page, organizationId: string, organization: string): Promise<Place> {
  const project = await apiWrite(page, organizationId, "/api/v1/projects", {
    name: `Dossier ${organization}`,
    logo: { color: "#ff7a45" },
  });
  const name = `Maquettes ${organization}`;
  const board = await apiWrite(page, organizationId, `/api/v1/projects/${project.id}/boards`, {
    name,
  });
  return {
    organizationId,
    organization,
    projectId: project.id,
    boardId: board.id,
    pageId: board.page.id,
    board: name,
  };
}

/** The person in both, made through the API, which leaves the session on the first. */
async function inBoth(
  page: Page,
  signUp: (options?: AccountOptions, target?: BrowserContext) => Promise<Account>,
  trackAccount: (email: string, organizationId?: string) => void,
) {
  const account = await signUp({ name: "Nathaniel", organization: "Acme" });
  await page.goto(paths.fr.dashboard);
  const other = await auth(page, "create", {
    name: "Beta",
    slug: `beta-${crypto.randomUUID().slice(0, 8)}`,
    keepCurrentActiveOrganization: true,
  });
  trackAccount(account.email, other.id);
  const acme = await furnish(page, account.organization?.id ?? "", "Acme");
  const beta = await furnish(page, other.id, "Beta");
  return { account, acme, beta };
}

const switcher = (page: Page) =>
  page.getByRole("button", { name: new RegExp(t("fr", "organizations.switcher.label")) });
/** The tab is in `place`'s organization: its sidebar names it, and lists its projects alone. */
async function expectIn(page: Page, place: Place, other: Place) {
  await expect(switcher(page)).toContainText(place.organization);
  const project = (of: Place) =>
    page.locator('a[data-sidebar="menu-button"]', { hasText: `Dossier ${of.organization}` });
  await expect(project(place)).toBeVisible();
  await expect(project(other)).toHaveCount(0);
}
const boardCard = (page: Page, name: string) =>
  page.getByRole("main").getByRole("link", { name: new RegExp(name) });

async function switchTo(page: Page, organization: string) {
  await switcher(page).click();
  await page.getByRole("menuitemradio", { name: organization }).click();
}

test("MEM-09, MEM-12: a link into another of my organizations opens, whichever the session holds", async ({
  page,
  signUp,
  trackAccount,
}) => {
  test.slow();
  const { acme, beta } = await inBoth(page, signUp, trackAccount);
  const screenId = await writeScreen(page, beta.organizationId, beta, SCREEN);
  const at = (page: "" | "/play" | "/dev" | "/components" | "/survey") =>
    localizedPath("fr", `/boards/[boardId]${page}`, { boardId: beta.boardId });
  const board = at("");

  for (const [address, shown] of [
    [board, page.getByText(beta.board).first()],
    [`${board}?page=${beta.pageId}`, page.getByText(beta.board).first()],
    [`${board}?screen=${screenId}`, page.getByText(beta.board).first()],
    [`${at("/play")}?screen=${screenId}`, page.locator("iframe").first()],
    [at("/dev"), page.getByText("Accueil").first()],
    [at("/components"), page.getByRole("heading").first()],
    [at("/survey"), page.getByRole("heading").first()],
    [`/fr/projets/${beta.projectId}`, boardCard(page, beta.board)],
  ] as const) {
    const answer = await page.goto(address);
    expect(answer?.status(), address).toBe(200);
    // Opened where it was asked, with no detour by a home, and read: none of its reads is refused.
    expect(new URL(page.url()).pathname, address).toContain(new URL(address, page.url()).pathname);
    await expect(shown, address).toBeVisible({ timeout: 15_000 });
  }
  await expectIn(page, beta, acme);

  // MEM-12: out of the board, its own organization's home, not the one the session holds.
  await page.goto(board);
  await page.getByRole("button", { name: t("fr", "boards.menu.open") }).click();
  await page
    .getByRole("button", {
      name: t("fr", "boards.menu.back").replace("{project}", `Dossier ${beta.organization}`),
    })
    .click();
  await expect(page).toHaveURL(new RegExp(`/fr/projets/${beta.projectId}$`));
  await expectIn(page, beta, acme);

  // The session was never moved: a bare address opens where it was, on its recent boards (BRD-49).
  await page.goto(paths.fr.dashboard);
  await expect(page).toHaveURL(new RegExp(`/fr/recents\\?.*${acme.organizationId}$`));
  await expect(boardCard(page, acme.board)).toBeVisible();
});

test("MEM-10, MEM-11: two tabs on two organizations read, write, follow live and reload, each in its own", async ({
  page: acmeTab,
  signUp,
  trackAccount,
}) => {
  test.slow();
  const { acme, beta } = await inBoth(acmeTab, signUp, trackAccount);
  const betaTab = await acmeTab.context().newPage();
  await acmeTab.goto(`/fr/projets/${acme.projectId}`);
  await betaTab.goto(`/fr/projets/${beta.projectId}`);
  await expectIn(acmeTab, acme, beta);
  await expectIn(betaTab, beta, acme);

  // Each writes in its own, by hand.
  for (const [tab, name] of [
    [acmeTab, "Fait dans Acme"],
    [betaTab, "Fait dans Beta"],
  ] as const) {
    const home = tab.url();
    await tab.getByRole("button", { name: t("fr", "boards.grid.newBoard") }).click();
    const field = tab.getByRole("dialog").getByRole("textbox");
    await field.fill(name);
    await field.press("Enter");
    await expect(tab).toHaveURL(/\/fr\/tableaux\//);
    await tab.goto(home);
    await expect(boardCard(tab, name)).toBeVisible();
  }
  await expect(boardCard(acmeTab, "Fait dans Beta")).toHaveCount(0);

  // Each follows its own live: a board made elsewhere shows with nothing asked of the tab.
  for (const [tab, place, name] of [
    [acmeTab, acme, "Venu dans Acme"],
    [betaTab, beta, "Venu dans Beta"],
  ] as const) {
    await apiWrite(tab, place.organizationId, `/api/v1/projects/${place.projectId}/boards`, {
      name,
    });
    await expect(boardCard(tab, name)).toBeVisible({ timeout: 15_000 });
  }

  // A page that names no project keeps its tab's organization through a reload.
  await betaTab.getByRole("link", { name: t("fr", "boards.recents.title") }).click();
  await expect(betaTab).toHaveURL(new RegExp(`${beta.organizationId}$`));
  for (const tab of [acmeTab, betaTab]) await tab.reload();
  await expectIn(acmeTab, acme, beta);
  await expectIn(betaTab, beta, acme);
  await expect(boardCard(betaTab, beta.board)).toBeVisible();

  // A switch, from a project the other organization does not have: its home, in this tab alone.
  await acmeTab.bringToFront();
  await switchTo(acmeTab, beta.organization);
  await expect(acmeTab).toHaveURL(new RegExp(`/fr/recents\\?.*${beta.organizationId}$`));
  await expectIn(acmeTab, beta, acme);
  await acmeTab.goBack();
  await expect(acmeTab).toHaveURL(new RegExp(`/fr/projets/${acme.projectId}$`));
  await expectIn(acmeTab, acme, beta);
  await expect(boardCard(acmeTab, "Venu dans Acme")).toBeVisible();
  await acmeTab.goForward();
  await expectIn(acmeTab, beta, acme);

  // The same page of the other one, from one that both have, the other tab where it was.
  await switchTo(betaTab, acme.organization);
  await expect(betaTab).toHaveURL(new RegExp(`${acme.organizationId}$`));
  await expect(boardCard(betaTab, acme.board)).toBeVisible();
  await expect(boardCard(betaTab, beta.board)).toHaveCount(0);
  await expectIn(acmeTab, beta, acme);
  await acmeTab.reload();
  await expectIn(acmeTab, beta, acme);
  for (const tab of [acmeTab, betaTab])
    await expect(tab.getByText(t("fr", "common.errors.NO_ACTIVE_ORGANIZATION"))).toHaveCount(0);
});

test("BRD-47, MEM-09: a board copied to the other organization opens from its confirmation", async ({
  page,
  signUp,
  trackAccount,
}) => {
  const { acme, beta } = await inBoth(page, signUp, trackAccount);
  await page.goto(`/fr/projets/${acme.projectId}`);
  await page
    .getByRole("button", {
      name: t("fr", "boards.grid.actions").replace("{name}", acme.board),
    })
    .click();
  await page.getByRole("menuitem", { name: t("fr", "boards.grid.duplicate") }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(t("fr", "boards.grid.copy.name")).fill("Copie chez Beta");
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: `Dossier ${beta.organization}` }).click();
  await dialog.getByRole("button", { name: t("fr", "boards.grid.copy.submit") }).click();
  await page.getByRole("button", { name: t("fr", "boards.grid.copy.open") }).click();

  await expect(page).toHaveURL(/\/fr\/tableaux\//);
  await expect(page.getByText("Copie chez Beta").first()).toBeVisible({ timeout: 15_000 });
  // Read and written in its own: a page added there is kept.
  await page.reload();
  await expect(page.getByText("Copie chez Beta").first()).toBeVisible({ timeout: 15_000 });
});

test("MEM-11: Back to a page of a board, from a board of the other organization, shows it in its own", async ({
  page,
  signUp,
  trackAccount,
}) => {
  const { acme, beta } = await inBoth(page, signUp, trackAccount);
  await page.goto(localizedPath("fr", "/boards/[boardId]/components", { boardId: beta.boardId }));
  await page.getByRole("main").getByRole("link").first().click();
  await page.getByRole("button", { name: t("fr", "boards.menu.open") }).click();
  await page
    .getByRole("button", {
      name: t("fr", "boards.menu.back").replace("{project}", `Dossier ${beta.organization}`),
    })
    .click();
  await expectIn(page, beta, acme);
  await switchTo(page, acme.organization);
  await expectIn(page, acme, beta);
  await boardCard(page, acme.board).click();
  await expect(page).toHaveURL(new RegExp(acme.boardId));
  await expect(page.getByRole("button", { name: t("fr", "boards.menu.open") })).toBeVisible();

  // From a board to another's page, their shared layout stays as it was served, in the first's
  // organization: only the page reached can say its own.
  const named = new Set<string | undefined>();
  page.on("request", (request) => {
    if (request.url().includes(beta.boardId) && request.url().includes("/api/v1/"))
      named.add(request.headers()["x-organization-id"]);
  });
  await page.evaluate(() => window.history.go(-4));
  await expect(page).toHaveURL(new RegExp(`${beta.boardId}/composants`));
  await expect.poll(() => [...named]).toEqual([beta.organizationId]);
});

test("MEM-13: a board of an organization I am not in reads as one that does not exist", async ({
  page,
  signUp,
  newContext,
  trackAccount,
}) => {
  const { beta } = await inBoth(page, signUp, trackAccount);
  const stranger = await newContext();
  const strangerPage = await stranger.newPage();
  const julian = await signUp({ name: "Julian", organization: null }, stranger);
  const title = strangerPage.getByRole("heading", { level: 1 });

  const said: string[] = [];
  for (const boardId of [beta.boardId, crypto.randomUUID()]) {
    const answer = await strangerPage.goto(`/fr/tableaux/${boardId}`);
    expect(answer?.status()).toBe(404);
    await expect(title).toHaveText(t("fr", "common.closedLink.board"));
    // The account signed in, which may be the wrong one of two, and the way to their own boards.
    await expect(strangerPage.getByRole("main").getByText(julian.email)).toBeVisible();
    said.push((await strangerPage.getByRole("main").textContent()) ?? "");
  }
  expect(said[0]).toBe(said[1]);
  await expectScreenInBothThemes(strangerPage, {
    reach: async () => {
      await strangerPage.goto(`/fr/projets/${beta.projectId}`);
      await expect(title).toHaveText(t("fr", "common.closedLink.project"));
    },
  });
  // An address that is no page at all names the account too.
  await strangerPage.goto("/fr/nulle-part");
  await expect(title).toHaveText(t("fr", "common.notFoundTitle"));
  await expect(strangerPage.getByRole("main").getByText(julian.email)).toBeVisible();
  await strangerPage.goBack();
  await strangerPage.getByRole("link", { name: t("fr", "common.closedLink.boards") }).click();
  await expect(strangerPage).toHaveURL(new RegExp(`${paths.fr.dashboard}`));
});

test("MEM-14: removed from an organization, the tab that shows it says so and goes home, the other untouched", async ({
  page,
  signUp,
  newContext,
  trackAccount,
}) => {
  test.slow();
  const { beta } = await inBoth(page, signUp, trackAccount);
  const memberContext = await newContext();
  const memberTab = await memberContext.newPage();
  const member = await signUp({ name: "Maya", organization: "Chez Maya" }, memberContext);
  await memberTab.goto(paths.fr.dashboard);
  const own = await furnish(memberTab, member.organization?.id ?? "", "Chez Maya");
  await auth(page, "invite-member", {
    email: member.email,
    role: "editor",
    organizationId: beta.organizationId,
  });
  await auth(memberTab, "accept-invitation", {
    invitationId: await readInvitationId(member.email),
  });
  await apiWrite(page, beta.organizationId, "/api/v1/shares", {
    target: { kind: "project", id: beta.projectId },
    email: member.email,
    access: "edit",
  });
  const ownTab = await memberContext.newPage();
  await ownTab.goto(`/fr/projets/${own.projectId}`);
  await memberTab.goto(`/fr/projets/${beta.projectId}`);
  await expectIn(memberTab, beta, own);

  await auth(page, "remove-member", {
    memberIdOrEmail: member.email,
    organizationId: beta.organizationId,
  });

  await expect(memberTab.getByText(t("fr", "common.errors.NO_ACTIVE_ORGANIZATION"))).toBeVisible({
    timeout: 45_000,
  });
  // Of one organization again, whose addresses name none: only what the page shows says which.
  await expect(memberTab).toHaveURL(/\/fr\/recents$/);
  await expectIn(memberTab, own, beta);
  await expectIn(ownTab, own, beta);
  const closed = await memberTab.goto(`/fr/projets/${beta.projectId}`);
  expect(closed?.status()).toBe(404);
});
