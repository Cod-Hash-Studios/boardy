import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { apiWrite } from "./helpers";
import { folderOf, put } from "./seed-screens";

/**
 * What the pictures of the app show (`looks.spec.ts`, `app-looks.spec.ts`): the folder they are
 * written in, a shop being designed, and a board opened on it.
 */
export const LOOKS = process.env.E2E_LOOKS ?? "";
export const THEMES = ["light", "dark"] as const;

/** The pictures of one theme, `<name>-<theme>.png`, the app opened in it. */
export function picturesIn(theme: (typeof THEMES)[number]) {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto("/robots.txt");
    await page.evaluate((value) => localStorage.setItem("theme", value), theme);
  });
  return async (page: Page, name: string) => {
    // What the network and the pages of the screens still owe, which nothing on the board says.
    await page.waitForTimeout(1_500);
    await page.screenshot({
      path: join(LOOKS, `${name}-${theme}.png`),
      animations: "disabled",
    });
  };
}

const VARIABLES = `:root{--creme:#fbf1e6;--papier:#ffffff;--encre:#2b1206;--ecorce:#6f5444;--braise:#b9470f;
--font-texte:"DM Sans",sans-serif;--text-titre:72px;--text-sous-titre:36px;--text-corps:18px;--text-note:15px;
--space-s:12px;--space-m:24px;--space-l:48px;--space-xl:80px;--radius-carte:20px;--radius-bouton:999px;
--shadow-carte:0 12px 32px rgb(43 18 6 / .1)}`;
const NIGHT =
  '[data-theme="nuit"]{--creme:#24130c;--papier:#38211a;--encre:#fbf1e6;--ecorce:#d6bda9}';
export const PARTS = {
  bouton: `<script type="application/json" data-cb-component>{"settings":{"variante":{"values":["principal","discret"],"default":"principal"}},"states":["hover"]}</script><a style="display:inline-flex;padding:18px 32px;border-radius:var(--radius-bouton);background:var(--braise);color:#fff;font:600 18px var(--font-texte)"><slot>Choisir mon café</slot></a>`,
  "carte-cafe": `<div style="width:280px;padding:16px;background:var(--papier);border-radius:var(--radius-carte);box-shadow:var(--shadow-carte);font:18px var(--font-texte);color:var(--encre)"><b>Éthiopie, Yirgacheffe</b><p style="margin:8px 0;color:var(--ecorce)">Jasmin et pêche</p><p style="margin:0">14,50 €</p></div>`,
};
const BASE = `*{box-sizing:border-box}body{margin:0;background:var(--creme);color:var(--encre);font-family:var(--font-texte);font-size:var(--text-corps);line-height:1.5}
h1,h2,h3,p{margin:0}h1{font-size:var(--text-titre);line-height:1.02;letter-spacing:-.035em;font-weight:700}h2{font-size:var(--text-sous-titre);line-height:1.1;letter-spacing:-.02em}
img{display:block;width:100%;object-fit:cover;border-radius:var(--radius-carte)}a{color:inherit;text-decoration:none}
.bouton{display:inline-flex;justify-self:start;padding:18px 32px;border-radius:var(--radius-bouton);background:var(--braise);color:#fff;font-weight:600}.discret{color:var(--ecorce)}`;
const document = (title: string, style: string, body: string) =>
  `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<link rel="stylesheet" href="fonts/dm-sans.css"><link rel="stylesheet" href="variables.css"><style>${BASE}${style}</style></head><body>${body}</body></html>`;

const MENU = `<header style="display:flex;align-items:center;gap:32px;padding:28px var(--space-xl)"><a href="accueil.html" style="font-weight:700;font-size:22px;margin-right:auto">Brûlerie Nord</a><a href="fiche.html">Cafés</a><a href="#">Abonnement</a><a href="#">Atelier</a><a href="panier.html" style="font-weight:600">Panier (2)</a></header>`;
const INCLUDED = '<boardy-part src="parts/menu.html"></boardy-part>';
const OFFER = '<p class="discret offre">Livraison offerte dès 35 €</p>';
const ORIGINS = [
  ["ethiopie", "Éthiopie, Yirgacheffe", "Jasmin et pêche", "14,50 €"],
  ["colombie", "Colombie, Huila", "Cacao et noisette", "12,90 €"],
  ["kenya", "Kenya, Nyeri", "Cassis et pamplemousse", "15,80 €"],
] as const;
export const HOME = document(
  "Accueil",
  `.hero{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr auto auto 1fr;column-gap:var(--space-l);row-gap:var(--space-m);padding:var(--space-m) var(--space-xl) var(--space-xl)}
.hero h1{align-self:end;color:#2f1509}.hero img{grid-column:2;grid-row:1/5;height:600px;border-radius:24px}
.origines{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--space-m);padding:0 var(--space-xl) var(--space-xl)}.origines h2{grid-column:1/-1}
.carte{display:flex;flex-direction:column;gap:6px;padding:var(--space-s) var(--space-s) var(--space-m);background:var(--papier);border-radius:var(--radius-carte);box-shadow:var(--shadow-carte)}.carte img{height:230px;margin-bottom:10px}
@media(max-width:900px){header{gap:16px!important;padding:20px!important}header a:nth-child(3),header a:nth-child(4){display:none}.hero{display:flex;flex-direction:column;padding:20px}.hero h1{align-self:start;font-size:44px}.hero img{height:300px}.origines{grid-template-columns:1fr;padding:20px}}`,
  `${INCLUDED}<section class="hero"><h1>Torréfié ce matin, chez vous jeudi.</h1><p class="discret">Des cafés de petites fermes, torréfiés à Lille le mardi et postés le jour même.</p><a class="bouton" href="fiche.html">Choisir mon café</a><img src="assets/sachet.webp" alt="Un sachet de café posé sur des grains"></section>
<section class="origines"><h2>Trois cafés cette semaine</h2>${ORIGINS.map(([image, name, taste, price]) => `<div class="carte"><img src="assets/${image}.webp" alt=""><h3>${name}</h3><p class="discret">${taste}</p><p>${price} les 250 g</p></div>`).join("")}</section>`,
);
export const product = (offer: string) =>
  document(
    "Fiche café",
    `.fiche{display:grid;grid-template-columns:1fr 1fr;gap:var(--space-l);padding:var(--space-m) var(--space-xl) var(--space-xl)}.fiche>img{height:680px}
.choix{display:flex;flex-direction:column;justify-content:center;gap:var(--space-m)}.choix h1{font-size:60px}.prix{font-size:var(--text-sous-titre);font-weight:600}.formats{display:flex;gap:var(--space-s)}.formats span{padding:12px 20px;background:var(--papier);border-radius:var(--radius-bouton)}.choix .bouton{align-self:flex-start}`,
    `${INCLUDED}<section class="fiche"><img src="assets/sachet.webp" alt="Le sachet d'Éthiopie Yirgacheffe"><div class="choix"><p class="discret">Éthiopie, 1 900 m d'altitude</p><h1>Yirgacheffe</h1><p>Un café clair et floral, avec une fin de pêche blanche. Le meilleur choix pour une méthode douce.</p><p class="prix">14,50 €</p><div class="formats"><span>En grains</span><span>Moulu filtre</span><span>Moulu piston</span></div><a class="bouton" href="panier.html">Ajouter au panier</a>${offer}</div></section>`,
  );
export const CART = document(
  "Panier",
  `body{padding:28px 20px;display:flex;flex-direction:column;gap:var(--space-m);min-height:844px}h1{font-size:40px}
.ligne{display:grid;grid-template-columns:88px 1fr auto;gap:14px;align-items:center;padding:12px;background:var(--papier);border-radius:var(--radius-carte)}.ligne img{height:88px;border-radius:12px}.ligne p{font-size:var(--text-note)}
.total{display:flex;justify-content:space-between;margin-top:auto;font-size:22px;font-weight:700}.bouton{justify-content:center}`,
  `<h1>Ton panier</h1>${ORIGINS.slice(0, 2)
    .map(
      ([image, name, , price]) =>
        `<div class="ligne"><img src="assets/${image}.webp" alt=""><div><h3 style="font-size:17px">${name}</h3><p class="discret">250 g, en grains</p></div><b>${price}</b></div>`,
    )
    .join(
      "",
    )}<p class="discret">Torréfié mardi, livré jeudi 14 janvier.</p><div class="total"><span>Total</span><span>27,40 €</span></div><a class="bouton" href="accueil.html">Payer 27,40 €</a>`,
);

export const PLACES = {
  "accueil.html": { x: 0, y: 0, w: 1440, h: 1180 },
  "fiche.html": { x: 1600, y: 0, w: 1440, h: 860 },
  "panier.html": { x: 3200, y: 0, w: 390, h: 844 },
} as const;
/** The product's photos, cut out of one the landing shows. */
const PHOTO = join(import.meta.dirname, "../../landing/src/images/gen-coffee.webp");
const CUTS = {
  sachet: [600, 62, 600, 543],
  ethiopie: [30, 641, 164, 119],
  colombie: [438, 642, 161, 118],
  kenya: [849, 642, 177, 118],
} as const;

async function sendPhotos(page: Page, agent: APIRequestContext, projectId: string) {
  const whole = readFileSync(PHOTO).toString("base64");
  for (const [name, cut] of Object.entries(CUTS)) {
    const data = await page.evaluate(
      async ([whole, [x, y, w, h]]) => {
        const bytes = Uint8Array.from(atob(whole), (letter) => letter.charCodeAt(0));
        const canvas = Object.assign(window.document.createElement("canvas"), {
          width: w * 2,
          height: h * 2,
        });
        const drawn = await createImageBitmap(new Blob([bytes]), x, y, w, h);
        canvas.getContext("2d")?.drawImage(drawn, 0, 0, w * 2, h * 2);
        return canvas.toDataURL("image/webp", 0.9).split(",")[1];
      },
      [whole, cut] as const,
    );
    const path = `/api/v1/projects/${projectId}/assets/${name}.webp`;
    await put(agent, path, { mediaType: "image/webp", data });
  }
}

/** A board with nothing on it yet, in a project of its own. */
export async function seedEmpty(page: Page, organizationId: string) {
  await page.goto("/dashboard");
  const project = await apiWrite(page, organizationId, "/api/v1/projects", {
    name: "Brûlerie Nord",
    logo: { color: "#b9470f" },
  });
  const board = await apiWrite(page, organizationId, `/api/v1/projects/${project.id}/boards`, {
    name: "Boutique en ligne",
  });
  return { project, boardId: board.id as string, pageId: board.page.id as string };
}

/** A shop being designed: its home, a product and a phone's cart, sharing a menu and a sheet. */
export async function seedShop(page: Page, organizationId: string) {
  const { project, boardId, pageId } = await seedEmpty(page, organizationId);
  const parentId = crypto.randomUUID();
  await apiWrite(page, organizationId, `/api/v1/pages/${pageId}/changes`, {
    changes: [
      {
        op: "create",
        id: parentId,
        kind: "zone",
        name: "Parcours d'achat",
        x: -100,
        y: -160,
        w: 3790,
        h: 1440,
      },
    ],
  });
  const agent = await folderOf(page, organizationId, project.id, "Claude Code");
  await sendPhotos(page, agent, project.id);
  await put(agent, `/api/v1/projects/${project.id}/variables`, { css: `${VARIABLES}\n${NIGHT}` });
  await put(agent, `/api/v1/boards/${boardId}/parts/menu.html`, { html: MENU });
  for (const [name, html] of Object.entries(PARTS))
    await put(agent, `/api/v1/boards/${boardId}/parts/${name}.html`, { html });
  const write = async (path: keyof typeof PLACES, title: string, html: string) =>
    (
      await put(agent, `/api/v1/boards/${boardId}/screens/${path}`, {
        html,
        title,
        pageId,
        parentId,
        ...PLACES[path],
      })
    ).id;
  const home = await write("accueil.html", "Accueil", HOME);
  const item = await write("fiche.html", "Fiche café", product(OFFER));
  const cart = await write("panier.html", "Panier", CART);
  // Drawn by the worker: what a board shows from afar, and a phone's list.
  await expect
    .poll(
      async () => {
        const read = await (await page.request.get(`/api/v1/boards/${boardId}`)).json();
        const screens: { imageUrl: string | null }[] = read.data.page.screens;
        return screens.filter(({ imageUrl }) => imageUrl).length;
      },
      { timeout: 90_000 },
    )
    .toBe(3);
  return { projectId: project.id as string, boardId, pageId, home, item, cart, agent, write };
}

/** A phone's screen of the shop, its one link leading to the next. */
const inHand = (title: string, body: string) =>
  document(
    title,
    `body{padding:28px 20px;display:flex;flex-direction:column;gap:var(--space-m);min-height:844px}h1{font-size:44px}
img{height:300px}.carte img{height:150px}.bouton{justify-content:center;justify-self:stretch;margin-top:auto}`,
    body,
  );
export const IN_HAND = {
  "sachet.html": inHand(
    "Le sachet",
    `<h1>Yirgacheffe</h1><img src="assets/sachet.webp" alt=""><p class="discret">Jasmin et pêche blanche.</p><p style="font-size:28px;font-weight:700">14,50 €</p><a id="next" class="bouton" href="panier.html">Ajouter au panier</a>`,
  ),
  "panier.html": CART,
  "cafes.html": inHand(
    "Les cafés",
    `<h1>Trois cafés</h1>${ORIGINS.slice(0, 2)
      .map(
        ([image, name, , price]) =>
          `<div class="carte"><img src="assets/${image}.webp" alt=""><h3>${name}</h3><p>${price}</p></div>`,
      )
      .join("")}`,
  ),
  "suivi.html": inHand(
    "À jeudi",
    `<h1>À jeudi.</h1><img src="assets/kenya.webp" alt=""><p class="discret">Torréfié mardi, posté mercredi.</p><a class="bouton" href="cafes.html">Voir les cafés</a>`,
  ),
} as const;

/** The shop on phones, in three journeys, each a section of the page (PRO-22). */
export async function seedJourneys(page: Page, organizationId: string) {
  const { project, boardId, pageId } = await seedEmpty(page, organizationId);
  const at = [
    { name: "Order the coffee", x: 0, w: 1100, holds: ["sachet.html", "panier.html"] },
    { name: "Browse", x: 1300, w: 600, holds: ["cafes.html"] },
    { name: "After the order", x: 2100, w: 600, holds: ["suivi.html"] },
  ] as const;
  const zones = at.map((one) => ({ ...one, id: crypto.randomUUID() }));
  await apiWrite(page, organizationId, `/api/v1/pages/${pageId}/changes`, {
    changes: zones.map(({ id, name, x, w }) => ({
      op: "create",
      id,
      kind: "zone",
      name,
      x,
      y: 0,
      w,
      h: 1050,
    })),
  });
  const agent = await folderOf(page, organizationId, project.id, "Claude Code");
  await sendPhotos(page, agent, project.id);
  await put(agent, `/api/v1/projects/${project.id}/variables`, { css: VARIABLES });
  const screens: Record<string, string> = {};
  for (const { id: parentId, x, holds } of zones)
    for (const [index, path] of holds.entries())
      screens[path] = (
        await put(agent, `/api/v1/boards/${boardId}/screens/${path}`, {
          html: IN_HAND[path],
          title: /<title>(.*?)</.exec(IN_HAND[path])?.[1],
          pageId,
          parentId,
          x: x + 100 + index * 500,
          y: 100,
          w: 390,
          h: 844,
        })
      ).id;
  await expect
    .poll(
      async () => {
        const read = await (await page.request.get(`/api/v1/boards/${boardId}`)).json();
        const drawn: { imageUrl: string | null }[] = read.data.page.screens;
        return drawn.filter(({ imageUrl }) => imageUrl).length;
      },
      { timeout: 90_000 },
    )
    .toBe(4);
  return { projectId: project.id as string, boardId, pageId, screens, agent };
}
export type Shop = Awaited<ReturnType<typeof seedShop>>;

/** The board opened with a point of its page in the middle of the window. */
export async function openBoard(
  page: Page,
  { boardId, pageId }: Shop,
  { x, y, zoom }: { x: number; y: number; zoom: number },
) {
  // A page with no board on it, so none writes its own view over this one as it leaves.
  await page.goto("/robots.txt");
  await page.evaluate(([kept, value]) => localStorage.setItem(kept, value), [
    "board-view",
    JSON.stringify({
      state: { cameras: { [pageId]: { x: 720 / zoom - x, y: 450 / zoom - y, zoom } } },
      version: 0,
    }),
  ] as const);
  await page.goto(`/boards/${boardId}`);
  await expect(page.locator("iframe, canvas").first()).toBeVisible({ timeout: 30_000 });
}

/** Selects a screen by its name, above it. */
export async function select(page: Page, screenId: string) {
  const screen = page.locator(`[data-board-layer="live"] [data-screen="${screenId}"]`);
  await expect(screen.locator("iframe")).toHaveAttribute("data-shown", "1", { timeout: 30_000 });
  const box = await screen.boundingBox();
  if (!box) throw new Error("the screen has no place on the display");
  await page.mouse.click(box.x + 12, box.y - 8);
}

export const HOME_IN_VIEW = { x: 700, y: 590, zoom: 0.55 };
export const ITEM_IN_VIEW = { x: 2300, y: 430, zoom: 0.55 };
