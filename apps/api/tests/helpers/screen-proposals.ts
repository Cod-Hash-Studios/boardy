import { expect } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import type { ClientProposalsDTO, ProposalDTO } from "@app/types/modules/proposals/dto";
import { proposalLinks } from "../../src/db/schema";
import { serveScreensFile } from "../../src/modules/screens/origin";
import { expectSuccess } from "./assertions";
import { signInMember } from "./auth-mock";
import { db } from "./db";
import { insertTestAgentLink } from "./factories";
import { GET, keyed, POST, PUT } from "./request";
import { maquettesOf, screenHtml } from "./screens";

type App = Parameters<typeof PUT>[0];
type Link = Awaited<ReturnType<typeof insertTestAgentLink>>;

export const HERO = `<section class="hero"><p>Un mot</p><a href="#">Essayer</a></section><img src="a.png">`;

/** `home.html` and `cart.html` on a board, written by a link of `userId`, which is answered. */
export async function homeOn(
  app: App,
  userId: string,
  organizationId: string,
  { boardId, projectId }: { boardId: string; projectId: string },
): Promise<Link> {
  const link = await insertTestAgentLink(userId, organizationId, { projects: [projectId] });
  for (const [path, title] of [
    ["home.html", "Accueil"],
    ["cart.html", "Panier"],
  ] as const)
    await writeScreen(app, link, boardId, path, screenHtml(title, HERO));
  return link;
}

/** An owner signed in, `home.html` and `cart.html` on a board of theirs, and the link that wrote them. */
export async function signedInHome(app: App) {
  const { user, org } = await signInMember("owner");
  const world = await maquettesOf(org.id);
  return { ...world, user, org, link: await homeOn(app, user.id, org.id, world) };
}

export async function writeScreen(
  app: App,
  link: Link,
  boardId: string,
  path: string,
  html: string,
): Promise<void> {
  const { status } = await PUT(
    app,
    `/api/v1/boards/${boardId}/screens/${path}`,
    { html, overwrite: true },
    keyed(link),
  );
  if (status !== 200) throw new Error(`${path} answered ${status}`);
}

/** Another way to open the home: its hero replaced, its button's words, its ground. */
export const DARK = {
  name: "Le coup de feu",
  note: "Sombre, les plats d'abord",
  mood: { "--paper": "#101010" },
  layout: [{ element: ".hero", html: "<header><p>Ce soir</p></header>" }],
  content: [{ element: "h1", text: "Bonsoir" }],
};

export async function proposed(
  app: App,
  link: Link,
  boardId: string,
  body: object = { screen: "home.html", ...DARK },
): Promise<ProposalDTO> {
  const { status, json } = await POST(
    app,
    `/api/v1/boards/${boardId}/proposals`,
    body,
    keyed(link),
  );
  if (status !== 201) throw new Error(`the proposal answered ${status}: ${JSON.stringify(json)}`);
  expectSuccess<ProposalDTO>(json);
  return json.data;
}

/** What a proposal's address serves, the places its page counts apart; `null` for nothing. */
export async function pageAt(url: string | undefined): Promise<string | null> {
  const served = await serveScreensFile(url ?? "");
  return served && new TextDecoder().decode(served.body).replace(/ data-cb-at="\d+"/g, "");
}

/** A client's link to some places of a board, open for a week or until `expiresAt`. */
export async function clientLink(
  organizationId: string,
  boardId: string,
  places: string[],
  expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000),
): Promise<{ linkId: string; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const [row] = await db
    .insert(proposalLinks)
    .values({
      organizationId,
      boardId,
      name: "Léa",
      places,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt,
    })
    .returning({ id: proposalLinks.id });
  if (!row) throw new Error("the link was not kept");
  return { linkId: row.id, token };
}

/** What a client's link shows whoever holds it. */
export async function seenBy(app: App, token: string): Promise<ClientProposalsDTO> {
  const { status, json } = await GET(app, `/api/v1/public/proposals?token=${token}`);
  expect(status).toBe(200);
  expectSuccess<ClientProposalsDTO>(json);
  return json.data;
}

/** The address of the first page a client's link shows. */
export const pageSeenBy = async (app: App, token: string): Promise<string> =>
  (await seenBy(app, token)).places[0]?.proposals[0]?.pages[0]?.url ?? "";

/** The version a client's link shows a proposal at; `1.none` for one it shows not. */
export async function versionSeen(app: App, token: string, proposalId: string): Promise<string> {
  const { places } = await seenBy(app, token);
  const shown = places.flatMap((place) => place.proposals);
  return shown.find(({ id }) => id === proposalId)?.version ?? "1.none";
}

/** A client's opinion, of what they see now unless a version is named. */
export async function sendOpinion(
  app: App,
  {
    token,
    proposal,
    version,
    words = "",
  }: { token: string; proposal: string; version?: string; words?: string },
) {
  return POST(app, "/api/v1/public/proposals/opinions", {
    token,
    proposal,
    version: version ?? (await versionSeen(app, token, proposal)),
    words,
  });
}
