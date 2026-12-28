import type { Page } from "@playwright/test";
import { insertNotification } from "./db";
import { expect, test } from "./fixtures";
import { apiWrite, t } from "./helpers";
import { folderOf, html, put } from "./seed-screens";
import {
  HOME_IN_VIEW,
  LOOKS,
  openBoard,
  picturesIn,
  product,
  type Shop,
  seedEmpty,
  seedShop,
  select,
  THEMES,
} from "./seed-shop";
import { PHONE } from "./viewports";

/**
 * The rest of the app as pictures, beside `looks.spec.ts` and asked for with it: each screen full,
 * empty, waiting, failed, with a name as long as it may be, and with as much as a real team puts in.
 */
test.skip(!LOOKS, "the pictures are taken when E2E_LOOKS names their folder");
test.use({
  viewport: { width: 1440, height: 900 },
  // A browser of its own address: the account it makes is written to in the product's language.
  extraHTTPHeaders: async ({ clientIp }, use) => {
    await use({ "x-forwarded-for": clientIp, "accept-language": "en" });
  },
});

const COMPUTER = { width: 1440, height: 900 };
const LONG =
  "Refonte complète de la boutique en ligne de la Brûlerie Nord avant les fêtes de fin d'année";
const COLOURS = ["#b9470f", "#2f5d50", "#3b4cca", "#7a3e9d", "#c2185b", "#00695c", "#5d4037"];
const NAMES = [
  "Brûlerie Nord",
  "Carte cadeau",
  "Atelier de dégustation",
  "Espace pro",
  "Application de livraison",
  "Lettre du mardi",
  "Site des fermes",
];

/** A theme as another tool writes it: new values, changed ones, one that is no token, one theme of its own. */
const THEME_FILE = `@theme {
  --creme: #fff4e0; --ciel: #3aa0ff; --ciel-pale: #d8ecff; --text-geant: 96px; --radius-carte: 24px;
  --font-titre: "Fraunces", serif; --couleur-de-fond-des-cartes-de-la-saison-prochaine: #e7d9c9;
  --papier: #ffffff; --braise: #a83c08; --logo: url(https://example.com/a.png);
}
.dark { --ciel: #0b3d6b; --encre: #f4e9df }
@media (min-width: 900px) { :root { --space-xl: 120px } }`;
/** What a person draws under the screens. */
const DRAWN = [
  {
    object: {
      kind: "shape",
      shape: "rectangle",
      fill: "#ffe9d6",
      round: true,
      text: "Le client arrive depuis la lettre du mardi",
    },
    ...{ x: 0, y: 1500, w: 460, h: 280 },
  },
  {
    object: { kind: "shape", shape: "ellipse", text: "Il choisit un café" },
    ...{ x: 700, y: 1500, w: 460, h: 280 },
  },
  {
    object: { kind: "shape", shape: "diamond", text: "Livraison offerte ?" },
    ...{ x: 1400, y: 1500, w: 460, h: 280 },
  },
  {
    object: { kind: "note", text: "À vérifier avec Hélène : le prix de la livraison", size: 36 },
    ...{ x: 0, y: 1900, w: 800, h: 45 },
  },
  { object: { kind: "note", text: `${LONG}, et le reste` }, x: 0, y: 2020, w: 900, h: 25 },
];

const region = (page: Page, key: string) => page.getByRole("region", { name: t("en", key) });
const button = (page: Page, key: string) =>
  page.getByRole("button", { name: t("en", key), exact: true });

for (const theme of THEMES) {
  test.describe(theme, () => {
    const shoot = picturesIn(theme);
    const onPhone = async (page: Page, name: string) => {
      await page.setViewportSize(PHONE);
      await shoot(page, `telephone-${name}`);
      await page.setViewportSize(COMPUTER);
    };
    /** A screen while what it reads is on its way, then once it is refused. */
    const waitingThenRefused = async (
      page: Page,
      name: string,
      api: string | RegExp,
      open: () => Promise<unknown>,
    ) => {
      let refuse = () => {};
      const held = new Promise<void>((done) => {
        refuse = done;
      });
      const refusal = { success: false, error: { code: "INTERNAL_ERROR", message: "Refused" } };
      await page.route(api, async (route) => {
        await held;
        await route.fulfill({ status: 500, json: refusal });
      });
      await open();
      await shoot(page, `${name}-chargement`);
      refuse();
      const retry = button(page, "common.retry").first();
      await expect(retry).toBeVisible({ timeout: 20_000 });
      // A read asked again as the picture is taken shows its wait once more: taken again then.
      await expect(async () => {
        await shoot(page, `${name}-erreur`);
        expect(await retry.isVisible()).toBe(true);
      }).toPass({ timeout: 20_000 });
      await page.unrouteAll({ behavior: "wait" });
    };
    const studio = { name: "Camille Roux", organization: "Studio Rivage" };

    test("the home, its projects and their boards", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      await page.goto("/dashboard");
      await shoot(page, "accueil-vide");
      await onPhone(page, "accueil-vide");
      const project = await apiWrite(page, organizationId, "/api/v1/projects", {
        name: "Brûlerie Nord",
        logo: { color: "#b9470f" },
      });
      await page.goto(`/projects/${project.id}`);
      await shoot(page, "dossier-vide");
      await onPhone(page, "dossier-vide");
      await page.goto("/recents");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await shoot(page, "recents-vide");
    });

    test("a home full of work", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const shop = await seedShop(page, organizationId);
      const others: string[] = [];
      for (const [n, name] of NAMES.slice(1).entries()) {
        const project = await apiWrite(page, organizationId, "/api/v1/projects", {
          name,
          logo: { color: COLOURS[(n + 1) % COLOURS.length] },
        });
        others.push(project.id);
        await apiWrite(page, organizationId, `/api/v1/projects/${project.id}/boards`, {
          name: `${name}, premier jet`,
        });
      }
      for (const name of ["Fiches produit", "Tunnel d'achat", "E-mails", LONG, "Page d'accueil v2"])
        await apiWrite(page, organizationId, `/api/v1/projects/${shop.projectId}/boards`, { name });
      await page.goto(`/projects/${shop.projectId}`);
      await shoot(page, "dossier");
      await onPhone(page, "dossier");
      await page.getByRole("searchbox").first().fill("zzz");
      await expect(page.getByRole("link", { name: LONG })).toHaveCount(0);
      await shoot(page, "dossier-recherche-rien");
      await page.goto("/recents");
      await shoot(page, "recents");
      await onPhone(page, "recents");
      const long = await apiWrite(page, organizationId, "/api/v1/projects", {
        name: LONG,
        logo: { color: "#3b4cca" },
      });
      for (let n = 0; n < 24; n++)
        await apiWrite(page, organizationId, `/api/v1/projects/${long.id}/boards`, {
          name: n % 5 === 0 ? `${LONG}`.slice(0, 96 - n) : `Écran de travail ${n + 1}`,
        });
      for (let n = 0; n < 24; n++)
        await apiWrite(page, organizationId, "/api/v1/projects", {
          name: `Client ${String(n + 1).padStart(2, "0")}`,
          logo: { color: COLOURS[n % COLOURS.length] },
        });
      await page.goto(`/projects/${long.id}`);
      await shoot(page, "dossier-long");
      await onPhone(page, "dossier-long");
      await button(page, "projects.newProject").first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await shoot(page, "dossier-nouveau");
    });

    test("the settings", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      await page.goto("/settings/agents");
      await shoot(page, "reglages-agents-vide");
      await page.goto("/settings/archives");
      await shoot(page, "reglages-archives-vide");
      await page.goto("/notifications");
      await shoot(page, "notifications-vide");
      const { project, boardId } = await seedEmpty(page, organizationId);
      for (const name of ["Claude Code · MacBook de Camille", "Cursor · Studio", LONG.slice(0, 60)])
        await folderOf(page, organizationId, project.id, name);
      for (const name of ["Ancienne boutique", LONG]) {
        const board = await apiWrite(
          page,
          organizationId,
          `/api/v1/projects/${project.id}/boards`,
          { name },
        );
        await page.request.delete(`/api/v1/boards/${board.id}`, {
          headers: { origin: new URL(page.url()).origin, "x-organization-id": organizationId },
        });
      }
      for (const [n, author] of ["Hugo Martin", "Inès Haddad", "Camille Roux"].entries())
        await insertNotification({
          userId: account.userId,
          organizationId,
          type: "comment_reply",
          params: { boardId, author, screen: n === 1 ? LONG : "Accueil" },
        });
      for (const section of [
        "profile",
        "preferences",
        "notifications",
        "organization",
        "members",
        "agents",
        "activity",
        "archives",
      ]) {
        await page.goto(`/settings/${section}`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await shoot(page, `reglages-${section}`);
        await onPhone(page, `reglages-${section}`);
      }
      await page.goto("/notifications");
      await shoot(page, "notifications");
      await onPhone(page, "notifications");
      await waitingThenRefused(page, "reglages-archives", /\/api\/v1\/archives/, () =>
        page.goto("/settings/archives", { waitUntil: "commit" }),
      );
    });

    test("the survey of a board", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const empty = await seedEmpty(page, organizationId);
      await page.goto(`/boards/${empty.boardId}/survey`);
      await shoot(page, "releve-vide");
      const shop = await seedShop(page, organizationId);
      const survey = `/boards/${shop.boardId}/survey`;
      await page.goto(survey);
      await expect(button(page, "design.survey.effect.open")).toBeVisible({ timeout: 20_000 });
      await shoot(page, "releve");
      await onPhone(page, "releve");
      await waitingThenRefused(page, "releve", /\/api\/v1\/.*\/design-survey/, () =>
        page.goto(survey),
      );
      // A board drawn by several hands: as many colours, sizes and corners as each felt like.
      const loose = Array.from(
        { length: 60 },
        (_, n) =>
          `<p style="color:hsl(${n * 6} 60% ${30 + (n % 20)}%);font-size:${11 + (n % 23)}px;border-radius:${n % 19}px;background:hsl(${n * 6} 40% 9${n % 10}%);padding:8px">Ligne ${n}</p>`,
      ).join("");
      for (const n of [1, 2, 3])
        await put(shop.agent, `/api/v1/boards/${shop.boardId}/screens/brouillon-${n}.html`, {
          html: html(`Brouillon ${n}`, undefined, loose),
          title: `Brouillon ${n}`,
          pageId: shop.pageId,
          x: 5000 + n * 500,
          y: 0,
          w: 390,
          h: 844,
        });
      await page.goto(survey);
      await expect(button(page, "design.survey.effect.open")).toBeVisible({ timeout: 20_000 });
      await shoot(page, "releve-beaucoup");
    });

    test("the components' page", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const empty = await seedEmpty(page, organizationId);
      await page.goto(`/boards/${empty.boardId}/components`);
      await shoot(page, "page-composants-vide");
      await onPhone(page, "page-composants-vide");
      const shop = await seedShop(page, organizationId);
      const components = `/boards/${shop.boardId}/components`;
      await page.goto(`${components}?name=bouton`);
      await expect(page.locator("iframe").first()).toBeVisible({ timeout: 30_000 });
      await shoot(page, "page-composants");
      await onPhone(page, "page-composants");
      await waitingThenRefused(page, "page-composants", /\/api\/v1\/.*\/components(\/|\?|$)/, () =>
        page.goto(`${components}?name=bouton`),
      );
      for (let n = 0; n < 24; n++)
        await put(
          shop.agent,
          `/api/v1/boards/${shop.boardId}/parts/${n % 6 ? `ligne-${n}` : `carte-de-presentation-d-un-cafe-de-saison-${n}`}.html`,
          {
            html: `<p style="margin:0;padding:12px;background:#fff;color:#2b1206">Composant ${n}</p>`,
          },
        );
      await page.goto(components);
      await expect(page.locator("iframe").first()).toBeVisible({ timeout: 30_000 });
      await shoot(page, "page-composants-beaucoup");
    });

    test("the developer's view", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const empty = await seedEmpty(page, organizationId);
      await page.goto(`/boards/${empty.boardId}/dev`);
      await shoot(page, "dev-vide");
      const shop = await seedShop(page, organizationId);
      const dev = `/boards/${shop.boardId}/dev`;
      await page.goto(dev);
      await expect(page.locator("pre, code").first()).toBeVisible({ timeout: 30_000 });
      await shoot(page, "dev");
      await onPhone(page, "dev");
      const state = async () =>
        (await (await page.request.get(`/api/v1/boards/${shop.boardId}/delivery`)).json()).data
          .state as string;
      const delivered = await page.request.post(`/api/v1/boards/${shop.boardId}/deliveries`, {
        data: { state: await state() },
        headers: {
          origin: new URL(page.url()).origin,
          "x-organization-id": organizationId,
          "idempotency-key": crypto.randomUUID(),
        },
      });
      expect(delivered.ok(), await delivered.text()).toBe(true);
      await page.goto(dev);
      await shoot(page, "dev-livre");
      await shop.write("fiche.html", "Fiche café", product("<p>Livraison offerte dès 40 €</p>"));
      await page.goto(`${dev}?screen=${shop.item}`);
      await shoot(page, "dev-change");
      await page.goto(`${dev}?part=bouton`);
      await shoot(page, "dev-composant");
      await waitingThenRefused(page, "dev", /\/design-code|\/api\/v1\/.*\/play\b/, () =>
        page.goto(dev),
      );
    });

    test("the prototype and its map", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const empty = await seedEmpty(page, organizationId);
      await page.goto(`/boards/${empty.boardId}/play`);
      await shoot(page, "lecteur-vide");
      const shop = await seedShop(page, organizationId);
      // Drawn for a computer, it would play over the whole window, with none of its controls.
      const play = `/boards/${shop.boardId}/play?as=screen`;
      const map = () => button(page, "boards.play.map.title").first().click();
      await page.goto(play);
      await map();
      await expect(
        page.getByRole("heading", { name: t("en", "boards.play.map.title") }),
      ).toBeVisible();
      await shoot(page, "parcours");
      await onPhone(page, "parcours");
      const flow = (n: number) =>
        put(shop.agent, `/api/v1/boards/${shop.boardId}/screens/etape-${n}.html`, {
          html: html(n % 4 ? `Étape ${n}` : LONG, `etape-${n + 1}.html`),
          title: n % 4 ? `Étape ${n}` : LONG,
          pageId: shop.pageId,
          x: n * 500,
          y: 2000,
          w: 390,
          h: 844,
        });
      for (let n = 1; n <= 16; n++) await flow(n);
      await page.goto(play);
      await map();
      await shoot(page, "parcours-beaucoup");
      await waitingThenRefused(page, "lecteur", /\/api\/v1\/.*\/play\b/, () => page.goto(play));
    });

    test("the history of a board", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const empty = await seedEmpty(page, organizationId);
      const open = async (boardId: string) => {
        await page.goto(`/boards/${boardId}`);
        await button(page, "boards.board.more").click();
        await page.getByRole("menuitem", { name: t("en", "boards.board.versions.open") }).click();
        await expect(region(page, "boards.board.versions.title")).toBeVisible();
      };
      await open(empty.boardId);
      await shoot(page, "historique-vide");
      const shop = await seedShop(page, organizationId);
      for (const name of ["Avant la refonte", "Présentée à Hélène", LONG.slice(0, 80)])
        await apiWrite(page, organizationId, `/api/v1/boards/${shop.boardId}/versions`, { name });
      await openBoard(page, shop, HOME_IN_VIEW);
      await button(page, "boards.board.more").click();
      await page.getByRole("menuitem", { name: t("en", "boards.board.versions.open") }).click();
      const history = region(page, "boards.board.versions.title");
      await expect(history.getByRole("button", { name: /Avant la refonte/ })).toBeVisible();
      await shoot(page, "historique");
      await history.getByRole("button", { name: /Avant la refonte/ }).click();
      await expect(button(page, "boards.board.versions.back")).toBeVisible({ timeout: 15_000 });
      await shoot(page, "historique-version");
      await waitingThenRefused(page, "historique", /\/api\/v1\/.*\/versions(\?|$)/, () =>
        open(shop.boardId),
      );
    });

    test("sharing", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const { project, boardId } = await seedEmpty(page, organizationId);
      const open = async () => {
        await page.goto(`/boards/${boardId}`);
        await button(page, "boards.board.share").click();
        await expect(page.getByRole("dialog")).toBeVisible();
      };
      await open();
      await shoot(page, "partage-vide");
      const invite = (kind: "board" | "project", id: string, email: string, access: string) =>
        apiWrite(page, organizationId, "/api/v1/shares", { target: { kind, id }, email, access });
      const people = [
        ["helene.marchand@brulerie-nord.example.com", "comment"],
        ["responsable.de.la.communication.et.des.partenariats@brulerie-nord.example.com", "view"],
        ["hugo@studio.example.com", "edit"],
      ] as const;
      for (const [email, access] of people) {
        await invite("board", boardId, email, access);
        await invite("project", project.id, email, access);
      }
      await open();
      await shoot(page, "partage");
      await page.goto(`/projects/${project.id}`);
      await button(page, "projects.share").click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await shoot(page, "partage-dossier");
      await onPhone(page, "partage-dossier");
      for (let n = 0; n < 14; n++)
        await invite("board", boardId, `invite-${n + 1}@studio.example.com`, "view");
      await open();
      await shoot(page, "partage-beaucoup");
      await waitingThenRefused(page, "partage", /\/shares/, open);
    });

    test("a board with nothing, then with too much", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const empty = await seedEmpty(page, organizationId);
      await page.goto(`/boards/${empty.boardId}`);
      await shoot(page, "tableau-vide");
      await onPhone(page, "tableau-vide");
      const shown = [
        ["proposals.board.list", "propositions-vide"],
        ["comments.board.list", "commentaires-vide"],
      ] as const;
      for (const [key, name] of shown) {
        await page
          .getByRole("button", { name: new RegExp(`^${t("en", key)}`) })
          .first()
          .click();
        await expect(region(page, key)).toBeVisible();
        await shoot(page, name);
        await page.keyboard.press("Escape");
      }
      const layers = region(page, "boards.board.layers.panel");
      await button(page, "boards.board.layers.open").click();
      await shoot(page, "calques-vide");
      await layers.getByRole("tab", { name: t("en", "boards.board.layers.tokens.title") }).click();
      await shoot(page, "jetons-vide");

      const { project } = empty;
      const agent = await folderOf(page, organizationId, project.id, "Claude Code");
      const crowded = await apiWrite(
        page,
        organizationId,
        `/api/v1/projects/${project.id}/boards`,
        {
          name: LONG,
        },
      );
      for (const [n, name] of [LONG.slice(0, 58), "Panier", "Compte", "Aide", "Réglages"].entries())
        await apiWrite(page, organizationId, `/api/v1/boards/${crowded.id}/pages`, {
          name,
          position: n + 1,
        });
      const rows = Array.from(
        { length: 40 },
        (_, n) =>
          `<section><h2>${n % 7 ? `Partie ${n + 1}` : `${LONG}, partie ${n + 1}`}</h2><p>Un texte de la partie ${n + 1}, assez long pour ne pas tenir sur une ligne du panneau.</p></section>`,
      ).join("");
      const pageId = crowded.page.id as string;
      const ids: string[] = [];
      for (let n = 0; n < 24; n++) {
        const title = n % 6 ? `Écran ${n + 1}` : `${LONG} ${n + 1}`.slice(0, 98);
        ids.push(
          (
            await put(agent, `/api/v1/boards/${crowded.id}/screens/ecran-${n + 1}.html`, {
              html: html(title, undefined, n ? "" : rows),
              title,
              pageId,
              x: (n % 8) * 460,
              y: Math.floor(n / 8) * 960,
              w: 390,
              h: 844,
            })
          ).id,
        );
      }
      const tokens = Array.from(
        { length: 70 },
        (_, n) =>
          `--${n % 9 ? `teinte-${n}` : `couleur-de-fond-des-cartes-de-saison-${n}`}:hsl(${n * 5} 60% 45%)`,
      ).join(";");
      await put(agent, `/api/v1/projects/${project.id}/variables`, { css: `:root{${tokens}}` });
      const board = { boardId: crowded.id, pageId } as Shop;
      await openBoard(page, board, { x: 1800, y: 1300, zoom: 0.3 });
      await layers.getByRole("tab", { name: t("en", "boards.board.layers.tokens.title") }).click();
      await shoot(page, "jetons-beaucoup");
      await layers.getByRole("tab", { name: t("en", "boards.board.layers.title") }).click();
      await openBoard(page, board, { x: 500, y: 420, zoom: 0.8 });
      await select(page, ids[0] ?? "");
      await shoot(page, "tableau-beaucoup");
      await page.goto(`/boards/${crowded.id}`);
      await onPhone(page, "tableau-beaucoup");
    });

    test("tokens brought from elsewhere", async ({ page, signUp }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const shop = await seedShop(page, organizationId);
      await openBoard(page, shop, HOME_IN_VIEW);
      await button(page, "boards.board.layers.open").click();
      const left = region(page, "boards.board.layers.panel");
      await left.getByRole("tab", { name: t("en", "boards.board.layers.tokens.title") }).click();
      const open = left.getByRole("button", { name: t("en", "design.tokens.import.open") });
      await open.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await shoot(page, "import");
      const see = async (words: string) => {
        await dialog.getByRole("textbox").fill(words);
        await button(page, "design.tokens.import.see").click();
      };
      await see("bonjour");
      await expect(dialog.getByRole("alert")).toBeVisible();
      await shoot(page, "import-rien");
      await see('{ "a": ');
      await shoot(page, "import-illisible");
      await see(THEME_FILE);
      const plan = dialog.getByRole("region", { name: t("en", "design.tokens.import.plan") });
      await expect(plan).toBeVisible();
      await shoot(page, "import-apercu");
      await plan.evaluate((one) => one.scrollTo(0, one.scrollHeight));
      await shoot(page, "import-apercu-bas");
      await button(page, "design.tokens.import.submit").click();
      await expect(dialog).toHaveCount(0);
      await shoot(page, "import-fait");
      await open.click();
      await see(":root{--creme:#fff4e0;--ciel:#3aa0ff}");
      await shoot(page, "import-deja-la");
    });

    test("what a person draws: its look, its lines among the layers, found by its words", async ({
      page,
      signUp,
    }) => {
      const account = await signUp(studio);
      const organizationId = account.organization?.id ?? "";
      const shop = await seedShop(page, organizationId);
      await apiWrite(page, organizationId, `/api/v1/pages/${shop.pageId}/changes`, {
        changes: DRAWN.map((one) => ({
          op: "create",
          id: crypto.randomUUID(),
          kind: "object",
          ...one,
        })),
      });
      await openBoard(page, shop, { x: 900, y: 1700, zoom: 0.6 });
      await button(page, "boards.board.layers.open").click();
      const left = region(page, "boards.board.layers.panel");
      const sought = left.getByRole("searchbox");
      const lines = left.getByRole("treeitem");
      await sought.fill("hélène");
      await expect(lines).toHaveCount(1);
      await shoot(page, "dessins-recherche");
      await sought.fill("zzz");
      await shoot(page, "dessins-recherche-rien");
      await sought.fill("");
      await lines.filter({ hasText: "Le client arrive" }).click();
      await expect(region(page, "boards.board.style.label")).toBeVisible();
      await shoot(page, "dessins-forme");
      await lines.filter({ hasText: "À vérifier avec" }).click();
      await shoot(page, "dessins-texte");
      await lines.filter({ hasText: "Il choisit" }).click({ modifiers: ["Shift"] });
      await shoot(page, "dessins-plusieurs");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+k");
      await expect(page.getByRole("dialog")).toBeVisible();
      await shoot(page, "palette");
      await page.keyboard.type("li");
      await shoot(page, "palette-dessins");
      await page.keyboard.press("Control+a");
      await page.keyboard.type("zzzz");
      await shoot(page, "palette-rien");
      await page.keyboard.press("Escape");
    });

    test("a block repeated, asked of an agent, and a screen with faults", async ({
      page,
      signUp,
      context,
    }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const account = await signUp(studio);
      const shop = await seedShop(page, account.organization?.id ?? "");
      await page.goto(`/boards/${shop.boardId}/survey`);
      const blocks = region(page, "design.survey.blocks.title");
      await expect(blocks).toBeVisible({ timeout: 20_000 });
      await blocks.getByRole("button").first().hover();
      await shoot(page, "blocs");
      await blocks.getByRole("button").first().click();
      await page.screenshot({ path: `${LOOKS}/blocs-copie-${theme}.png`, animations: "disabled" });
      await put(shop.agent, `/api/v1/boards/${shop.boardId}/screens/defauts.html`, {
        html: html(
          "Défauts",
          undefined,
          '<h1 style="width:900px">Un titre plus large que son cadre</h1><p style="color:#ddd">Un texte trop pâle</p><a href="nulle-part.html">Aller</a>',
        ),
        title: LONG.slice(0, 80),
        pageId: shop.pageId,
        x: 0,
        y: 1500,
        w: 390,
        h: 844,
      });
      await openBoard(page, shop, { x: 195, y: 1900, zoom: 0.8 });
      const mark = page.locator('[data-board-layer="marks"]').getByRole("img").first();
      await expect(mark).toBeVisible({ timeout: 30_000 });
      await mark.hover();
      await shoot(page, "ecran-defauts");
    });

    test("the organization a connector opens", async ({ page, signUp, trackAccount }) => {
      const account = await signUp(studio);
      const { origin } = new URL(page.url());
      const other = await page.request.post("/api/auth/organization/create", {
        data: {
          name: LONG.slice(0, 60),
          slug: `cliente-${crypto.randomUUID().slice(0, 8)}`,
          keepCurrentActiveOrganization: true,
        },
        headers: { origin },
      });
      trackAccount(account.email, (await other.json()).id);
      const back = "https://claude.ai/api/mcp/auth_callback";
      const registered = await page.request.post("/api/oauth/register", {
        data: { client_name: "Claude", redirect_uris: [back] },
        headers: { origin },
      });
      const asked = new URLSearchParams({
        response_type: "code",
        client_id: (await registered.json()).client_id,
        redirect_uri: back,
        code_challenge: "c".repeat(43),
        code_challenge_method: "S256",
      });
      await page.goto(`/oauth/authorize?${asked}`);
      const choice = page.getByRole("combobox", { name: t("en", "organizations.choice.label") });
      await expect(choice).toBeVisible();
      await shoot(page, "connecteur");
      await onPhone(page, "connecteur");
      await choice.click();
      await page.getByRole("option").nth(1).hover();
      await shoot(page, "connecteur-choix");
      await page.getByRole("option").nth(1).click();
      await shoot(page, "connecteur-autre");
      await page.goto("/oauth/authorize?x=1");
      await shoot(page, "connecteur-invalide");
      await onPhone(page, "connecteur-invalide");
      await page.goto("/dashboard");
      await page
        .getByRole("button", { name: /Studio Rivage/ })
        .first()
        .click();
      await shoot(page, "organisation-choix");
    });

    test("the page the app is taken from", async ({ page }) => {
      await page.goto("/download");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await shoot(page, "telechargement");
      await onPhone(page, "telechargement");
    });

    test("signed out, and lost", async ({ page }) => {
      await page.goto("/login");
      await shoot(page, "connexion");
      await onPhone(page, "connexion");
      await page.goto("/no-such-page");
      await expect(
        page.getByRole("heading", { name: t("en", "common.notFoundTitle") }),
      ).toBeVisible();
      await shoot(page, "introuvable");
      await page.goto(`/opinion/${"z".repeat(43)}`);
      await expect(
        page.getByRole("heading", { name: t("en", "common.lostLinkTitle") }),
      ).toBeVisible();
      await shoot(page, "client-lien-perdu");
      await page.goto(`/shared/${"z".repeat(32)}`);
      await shoot(page, "partage-lien-perdu");
    });
  });
}
