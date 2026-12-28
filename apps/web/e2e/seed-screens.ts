import { type APIRequestContext, type Page, request } from "@playwright/test";
import { readInvitationId } from "./db";
import { expect } from "./fixtures";
import { paths, t } from "./helpers";

/** A write of the API, as the signed-in person in the account's organization. */
export async function call(
  page: Page,
  organizationId: string,
  method: "POST",
  path: string,
  data: unknown,
): Promise<{ id: string; page?: { id: string } }> {
  const answer = await page.request.fetch(path, {
    method,
    data,
    headers: {
      origin: new URL(page.url()).origin,
      "x-organization-id": organizationId,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect(answer.ok(), `${method} ${path}: ${answer.status()}`).toBe(true);
  return (await answer.json()).data;
}

/**
 * The person's synced folder: a link made with the page's session,
 * then a sender of its own with no storage state, its bearer alone, since a screen is an agent's.
 */
export async function folderOf(
  page: Page,
  organizationId: string,
  projectId: string,
  name = "Claude Code · e2e",
) {
  const origin = new URL(page.url()).origin;
  const made = await page.request.fetch("/api/v1/agent-links", {
    method: "POST",
    data: {
      kind: "folder",
      name,
      scope: [{ kind: "project", id: projectId }],
    },
    headers: {
      origin,
      "x-organization-id": organizationId,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect(made.status(), `POST /api/v1/agent-links: ${made.status()}`).toBe(201);
  const { secret } = (await made.json()).data as { secret: string };
  return request.newContext({
    baseURL: origin,
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { authorization: `Bearer ${secret}`, origin },
  });
}

/** A write of the folder's link: the bearer alone, no cookie. */
export async function put(
  agent: APIRequestContext,
  path: string,
  data: unknown,
): Promise<{ id: string }> {
  const answer = await agent.fetch(path, {
    method: "PUT",
    data,
    headers: { "Idempotency-Key": crypto.randomUUID() },
  });
  expect(answer.ok(), `PUT ${path}: ${answer.status()}`).toBe(true);
  return (await answer.json()).data;
}

/** A screen's file written over by an agent, from the one the board holds. */
export async function rewrite(
  agent: APIRequestContext,
  boardId: string,
  path: string,
  html: string,
) {
  const at = `/api/v1/boards/${boardId}/screens/${path}`;
  const held = await agent.get(at);
  expect(held.ok(), `GET ${at}: ${held.status()}`).toBe(true);
  return put(agent, at, { html, base: (await held.json()).data.sha256 });
}

/** Shares a board with someone signed in on a page of their own, who comes in by it as an editor. */
export async function joinBoard(
  page: Page,
  organizationId: string,
  boardId: string,
  person: { page: Page; email: string },
) {
  await call(page, organizationId, "POST", "/api/v1/shares", {
    target: { kind: "board", id: boardId },
    email: person.email,
    access: "edit",
  });
  await person.page.goto("/dashboard");
  const headers = { origin: new URL(person.page.url()).origin };
  const invitationId = await readInvitationId(person.email);
  for (const [path, data] of [
    ["/api/auth/organization/accept-invitation", { invitationId }],
    ["/api/auth/organization/set-active", { organizationId }],
  ] as const) {
    const answer = await person.page.request.post(path, { data, headers });
    expect(answer.status(), path).toBe(200);
  }
}

/** A screen of a phone's size: its title, a link to the next screen when it names one, and a probe. */
export const html = (title: string, next?: string, body = "") => `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;font:16px system-ui;background:#fbfaf7}main{padding:28px 22px}a{display:block;margin-top:24px;padding:14px;background:#5b3df5;color:#fff}</style>
</head><body>${body}<main><h1>${title}</h1>${next ? `<a id="next" href="${next}">Continuer</a>` : ""}</main>
<script>
// What the screen can read of the person looking at it: no cookie (Screens are untrusted code), its
// sandbox giving it an origin of its own, which the API's own tests hold.
let cookie;
try { cookie = document.cookie; } catch { cookie = "blocked"; }
parent.postMessage({ type: "probe", title: ${JSON.stringify(title)}, cookie }, "*");
</script></body></html>`;

/** A board in a new project, its first page's id, and three screens written on it through the API. */
export async function seedScreens(page: Page, organizationId: string) {
  await page.goto(paths.en.dashboard);
  await page.getByRole("button", { name: t("en", "projects.first.open") }).click();
  const first = page.getByRole("main").getByLabel(t("en", "projects.first.nameLabel"));
  await first.fill("Pomelo");
  await first.press("Enter");
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const board = await call(page, organizationId, "POST", `/api/v1/projects/${projectId}/boards`, {
    name: "Maquettes app",
  });
  const pageId = board.page?.id ?? "";
  const agent = await folderOf(page, organizationId, projectId);
  // The person writes no screen: an agent's alone.
  const refused = await page.request.fetch(`/api/v1/boards/${board.id}/screens/refuse.html`, {
    method: "PUT",
    data: { html: html("Refusé") },
    headers: {
      origin: new URL(page.url()).origin,
      "x-organization-id": organizationId,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect(refused.status()).toBe(403);
  const write = (
    path: string,
    title: string,
    x: number,
    next?: string,
    body?: string,
    size = { w: 390, h: 844 },
  ) =>
    put(agent, `/api/v1/boards/${board.id}/screens/${path}`, {
      html: html(title, next, body),
      title,
      pageId,
      x,
      y: 0,
      ...size,
    });
  const home = await write("accueil.html", "Accueil", 0, "panier.html");
  const cart = await write("panier.html", "Panier", 500, "accueil.html");
  const part = (name: string, content: string) =>
    put(agent, `/api/v1/boards/${board.id}/parts/${name}`, { html: content });
  return { boardId: board.id, projectId, pageId, home: home.id, cart: cart.id, write, part, agent };
}

/**
 * `seedScreens`, with what the design's screens and the proposals show: the project's tokens and a
 * component, a third screen drawn with both, and two proposals of it.
 */
export async function seedDesign(page: Page, organizationId: string) {
  const seeded = await seedScreens(page, organizationId);
  const { agent, boardId, projectId } = seeded;
  await put(agent, `/api/v1/projects/${projectId}/variables`, {
    css: ':root{--creme:#fbf1e6;--encre:#2b1206;--text-corps:18px;--space-m:24px;--radius-carte:20px}[data-theme="nuit"]{--creme:#24130c;--encre:#fbf1e6}',
  });
  await seeded.part(
    "bouton.html",
    '<script type="application/json" data-cb-component>{"settings":{"variante":{"values":["principal","discret"],"default":"principal"}},"states":["hover"]}</script><a style="padding:18px 32px;border-radius:9px;background:#5b3df5;color:#fff"><slot>Choisir</slot></a>',
  );
  const { id: shop } = await seeded.write(
    "boutique.html",
    "Boutique",
    1000,
    "accueil.html",
    '<link rel="stylesheet" href="variables.css"><h2 style="font-size:21px;color:#5b3df5">Trois cafés</h2><cb-bouton>Choisir</cb-bouton>',
  );
  const propose = async (name: string, change: object) => {
    const answer = await agent.post(`/api/v1/boards/${boardId}/proposals`, {
      data: { screen: "boutique.html", name, ...change },
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
    expect(answer.ok(), `${name}: ${answer.status()} ${await answer.text()}`).toBe(true);
  };
  await propose("Le jour d'abord", { content: [{ element: "h1", text: "Chez vous jeudi" }] });
  await propose("Sombre", { mood: { "--creme": "#24130c", "--encre": "#fbf1e6" } });
  return { ...seeded, shop };
}
