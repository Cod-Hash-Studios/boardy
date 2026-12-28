import { type APIRequestContext, type Page, request } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectScreenInBothThemes, paths, t } from "./helpers";

const AGENTS = "/settings/agents";
const AGENT = "Claude Code · e2e";

/** A project made from the dashboard's first-project field, and a board in it through the API. */
async function seedBoard(page: Page, organizationId: string) {
  await page.goto(paths.en.dashboard);
  await page.getByRole("button", { name: t("en", "projects.first.open") }).click();
  const first = page.getByRole("main").getByLabel(t("en", "projects.first.nameLabel"));
  await first.fill("Pomelo");
  await first.press("Enter");
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const origin = new URL(page.url()).origin;
  const made = await page.request.fetch(`/api/v1/projects/${projectId}/boards`, {
    method: "POST",
    data: { name: "Maquettes app" },
    headers: {
      origin,
      "x-organization-id": organizationId,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect(made.ok(), `POST boards: ${made.status()}`).toBe(true);
  const board = (await made.json()).data as { id: string; page: { id: string } };
  return { origin, projectId, boardId: board.id, pageId: board.page.id };
}

/** The agent: its bearer alone, no storage state, no cookie. */
const agentOf = (origin: string, secret: string) =>
  request.newContext({
    baseURL: origin,
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { authorization: `Bearer ${secret}`, origin },
  });

const writeScreen = (agent: APIRequestContext, boardId: string, pageId: string, title: string) =>
  agent.fetch(`/api/v1/boards/${boardId}/screens/accueil.html`, {
    method: "PUT",
    data: {
      html: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1></body></html>`,
      title,
      pageId,
      x: 0,
      y: 0,
      w: 390,
      h: 844,
    },
    headers: { "Idempotency-Key": crypto.randomUUID() },
  });

test("AGT-02, AGT-06, BRD-07: a link made in the settings, a screen its agent writes shown as the agent's, the link removed and the next write refused", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedBoard(page, account.organization?.id ?? "");

  // The owner opens Réglages, Agents et MCP, from the settings' navigation.
  await page.goto(paths.en.profile);
  await page
    .getByRole("navigation", { name: t("en", "common.settings.label") })
    .getByRole("link", { name: t("en", "common.settings.sections.agents") })
    .click();
  await expect(page).toHaveURL(new RegExp(`${AGENTS}$`));
  // The account's own address first, in a window of its own.
  await page.getByRole("button", { name: t("en", "agents.ways.account.action") }).click();
  const address = page.getByRole("dialog", { name: t("en", "agents.connect.title") });
  await expect(address.getByText(/\/api\/mcp$/)).toBeVisible();
  await page.keyboard.press("Escape");

  // AGT-02, AGT-10: a folder's link, named, opened on one board of the project.
  await page.getByRole("button", { name: t("en", "agents.ways.folder.action") }).click();
  // In a window of its own, opened on the whole account: narrowed here to one board.
  const making = page.getByRole("dialog", { name: t("en", "agents.create.title") });
  await making.getByLabel(t("en", "agents.create.nameLabel")).fill(AGENT);
  await making.getByRole("button", { name: t("en", "agents.create.reach.some") }).click();
  await making
    .getByRole("button", { name: t("en", "agents.scope.showBoards").replace("{name}", "Pomelo") })
    .click();
  await making.getByRole("checkbox", { name: "Maquettes app" }).check();
  await making.getByRole("button", { name: t("en", "agents.create.submit") }).click();

  // The secret shown once, and the command, which names the board and never holds the secret.
  const made = page.getByRole("dialog", {
    name: t("en", "agents.secret.title").replace("{name}", AGENT),
  });
  await expect(made.getByText(t("en", "agents.secret.once"))).toBeVisible();
  const copyOf = (label: string) =>
    made.getByRole("button", { name: t("en", "common.copyBox.what").replace("{what}", label) });
  const secret = (
    await copyOf(t("en", "agents.secret.label")).locator("xpath=..").locator("code").textContent()
  )?.trim();
  expect(secret, "the secret shown").toBeTruthy();
  const commandBox = copyOf(t("en", "agents.secret.command")).locator("xpath=..").locator("code");
  await expect(commandBox).toContainText(seeded.boardId);
  const command = (await commandBox.textContent()) ?? "";
  expect(command).toContain("relier");
  expect(command).not.toContain(secret ?? "");
  await made.getByRole("button", { name: t("en", "agents.secret.done") }).click();
  await expect(made).toBeHidden();
  await expect(
    // Named by what it shows: the agent's name, then its line (WCAG 2.5.3).
    page.getByRole("button", { name: new RegExp(`^${AGENT}`) }),
  ).toBeVisible();

  // The board open, the agent writes a screen with its bearer alone: marked as the agent's.
  await page.goto(`/boards/${seeded.boardId}`);
  await expect(page.locator('[data-board-layer="live"]')).toBeAttached({ timeout: 20_000 });
  const agent = await agentOf(seeded.origin, secret ?? "");
  try {
    const written = await writeScreen(agent, seeded.boardId, seeded.pageId, "Accueil");
    expect(written.ok(), `PUT screen: ${written.status()}`).toBe(true);
    const screen = page.locator('[data-board-layer="live"] [data-screen][data-written="agent"]');
    await expect(screen.locator('iframe[title="Accueil"]')).toBeAttached({
      timeout: 2_000 + 1_000,
    });

    // AGT-06: the owner removes the link from its row's menu, and confirms.
    await page.goto(AGENTS);
    await page
      .getByRole("button", { name: t("en", "common.table.actionsFor").replace("{name}", AGENT) })
      .click();
    await page.getByRole("menuitem", { name: t("en", "agents.remove.action") }).click();
    const asked = page.getByRole("alertdialog", {
      name: t("en", "agents.remove.title").replace("{name}", AGENT),
    });
    await asked.getByRole("button", { name: t("en", "agents.remove.action") }).click();
    await expect(page.getByRole("button", { name: new RegExp(`^${AGENT}`) })).toBeHidden();

    // The agent's next write is refused.
    const refused = await writeScreen(agent, seeded.boardId, seeded.pageId, "Accueil 2");
    expect(refused.status()).toBe(401);
  } finally {
    await agent.dispose();
  }
});

test("the agents' settings, a link listed, pass an accessibility audit in both themes", async ({
  page,
  account,
}) => {
  const seeded = await seedBoard(page, account.organization?.id ?? "");
  const made = await page.request.fetch("/api/v1/agent-links", {
    method: "POST",
    data: {
      kind: "folder",
      name: AGENT,
      scope: [{ kind: "board", id: seeded.boardId }],
    },
    headers: {
      origin: seeded.origin,
      "x-organization-id": account.organization?.id ?? "",
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect(made.status(), `POST agent-links: ${made.status()}`).toBe(201);
  const row = page.getByRole("button", { name: new RegExp(`^${AGENT}`) });
  await page.goto(AGENTS);
  await expectScreenInBothThemes(page, { reach: () => expect(row).toBeVisible() });
});

test("the page that asks a person of two organizations to agree to a connector passes an accessibility audit in both themes", async ({
  page,
  account,
  trackAccount,
}) => {
  const { origin } = await seedBoard(page, account.organization?.id ?? "");
  const other = await page.request.post("/api/auth/organization/create", {
    data: {
      name: "Cliente",
      slug: `cliente-${crypto.randomUUID().slice(0, 8)}`,
      keepCurrentActiveOrganization: true,
    },
    headers: { origin },
  });
  trackAccount(account.email, (await other.json()).id as string);
  const back = "https://claude.ai/api/mcp/auth_callback";
  const registered = await page.request.fetch("/api/oauth/register", {
    method: "POST",
    data: { client_name: "Claude", redirect_uris: [back] },
    headers: { origin },
  });
  const ask = new URLSearchParams({
    response_type: "code",
    client_id: (await registered.json()).client_id as string,
    redirect_uri: back,
    code_challenge: "c".repeat(43),
    code_challenge_method: "S256",
  });
  await page.goto(`/oauth/authorize?${ask}`);
  await expectScreenInBothThemes(page, {
    reach: () =>
      expect(
        page.getByRole("combobox", { name: t("en", "organizations.choice.label") }),
      ).toHaveText(account.organization?.name ?? ""),
  });
});

test("AGT-03: a connector's client that holds no secret signs in through the web: it learns where, registers, its person agrees on the page, and its code opens the connector", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const { origin } = await seedBoard(page, account.organization?.id ?? "");
  // The client, with no cookie and no secret: told where to sign in, at this origin's root.
  const client = await request.newContext({
    baseURL: origin,
    storageState: { cookies: [], origins: [] },
  });
  const refused = await client.post("/api/mcp", {
    data: { jsonrpc: "2.0", id: 1, method: "ping" },
  });
  expect(refused.status()).toBe(401);
  const document = /resource_metadata="([^"]+)"/.exec(refused.headers()["www-authenticate"] ?? "");
  const resource = await (await client.get(new URL(document?.[1] ?? "").pathname)).json();
  expect(resource.resource).toBe(`${origin}/api/mcp`);
  const server = await (await client.get("/.well-known/oauth-authorization-server")).json();
  expect(server.issuer).toBe(origin);
  // It registers, then sends its person to the page, its challenge an S256.
  const back = "http://localhost:8090/callback";
  const registered = await client.post(new URL(server.registration_endpoint).pathname, {
    data: { client_name: "Claude", redirect_uris: [back] },
  });
  expect(registered.status()).toBe(201);
  const clientId = (await registered.json()).client_id as string;
  const verifier = "v".repeat(64);
  const challenge = Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  ).toString("base64url");
  const ask = new URL(server.authorization_endpoint);
  ask.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: back,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "state-1",
  }).toString();
  // The client's own address is no server here: what the browser is sent to is read, not loaded.
  const leaving = new Promise<string>((resolve) => {
    void page.route(`${back}**`, (route) => {
      resolve(route.request().url());
      void route.fulfill({ status: 200, contentType: "text/plain", body: "ok" });
    });
  });
  await page.goto(`${ask.pathname}${ask.search}`);
  await expect(
    page.getByRole("heading", {
      name: t("en", "agents.consent.title").replace("{client}", "Claude"),
    }),
  ).toBeVisible();
  await expect(
    page.getByText(t("en", "agents.consent.back").replace("{host}", "localhost:8090")),
  ).toBeVisible();
  // One press agrees: the person's whole account, no project to tick.
  await page.getByRole("button", { name: t("en", "agents.consent.submit") }).click();
  const returned = new URL(await leaving);
  expect(returned.searchParams.get("state")).toBe("state-1");
  // The code, exchanged as OAuth says, a form: the link's token, which opens the connector.
  const exchanged = await client.post(new URL(server.token_endpoint).pathname, {
    form: {
      grant_type: "authorization_code",
      code: returned.searchParams.get("code") ?? "",
      client_id: clientId,
      redirect_uri: back,
      code_verifier: verifier,
    },
  });
  expect(exchanged.status()).toBe(200);
  const token = (await exchanged.json()).access_token as string;
  const listed = await client.post("/api/mcp", {
    data: { jsonrpc: "2.0", id: 2, method: "tools/list" },
    headers: { authorization: `Bearer ${token}` },
  });
  expect(listed.status()).toBe(200);
  expect(
    ((await listed.json()).result.tools as { name: string }[]).map((tool) => tool.name),
  ).toContain("outline");
  // The link is the person's own, listed among their agents, a connector's.
  await page.goto(AGENTS);
  await expect(page.getByText(/Claude · connector/).first()).toBeVisible();
  await client.dispose();
});
