import { createHash } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import { type Account, expect, test } from "./fixtures";
import { apiWrite, t } from "./helpers";
import { folderOf, put } from "./seed-screens";
import {
  HOME,
  HOME_IN_VIEW,
  ITEM_IN_VIEW,
  LOOKS,
  openBoard,
  PARTS,
  type PLACES,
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
 * The app's screens as pictures, for a person to look at: no journey, and nothing compared. Asked for
 * alone, by the folder they are written in, which is how the build server's suite `looks` runs them:
 *
 *   E2E_LOOKS=/a/folder bun scripts/test-e2e.ts looks.spec.ts
 */
test.skip(!LOOKS, "the pictures are taken when E2E_LOOKS names their folder");
test.use({ viewport: { width: 1440, height: 900 } });

for (const theme of THEMES) {
  test.describe(theme, () => {
    const shoot = picturesIn(theme);
    const opened = async (page: Page, signUp: (options: object) => Promise<Account>) => {
      const account = await signUp({ name: "Camille Roux", organization: "Studio Rivage" });
      return seedShop(page, account.organization?.id ?? "");
    };

    test("the panels of a board", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      await openBoard(page, shop, { x: 1795, y: 560, zoom: 0.35 });
      await shoot(page, "tableau");
      await page
        .getByRole("button", { name: t("fr", "boards.board.layers.open"), exact: true })
        .click();
      const left = page.getByRole("region", { name: t("fr", "boards.board.layers.panel") });
      await expect(left).toBeVisible();
      await shoot(page, "calques-page");
      for (const name of [/Accueil$/, /Fiche café$/])
        await left.getByRole("treeitem", { name }).click({ modifiers: ["Shift"] });
      const look = page.getByRole("region", { name: t("fr", "boards.board.style.label") });
      await expect(look).toBeVisible();
      await shoot(page, "reglages-plusieurs");
      await page
        .getByRole("button", { name: t("fr", "boards.board.tools.rectangle"), exact: true })
        .click();
      await shoot(page, "reglages-forme");
      await openBoard(page, shop, HOME_IN_VIEW);
      await select(page, shop.home);
      const layer = (name: RegExp) => left.getByRole("treeitem", { name });
      const right = page.getByRole("region", { name: t("fr", "boards.board.element.panel") });
      await expect(layer(/^Titre · Torréfié/)).toBeVisible();
      await shoot(page, "calques-ecran");
      for (const [name, line] of [
        ["texte", /^Titre · Torréfié/],
        ["bouton", /^\S+ · Choisir mon café/],
        ["image", /^Image · Un sachet/],
        ["bloc", /^Section · /],
      ] as const) {
        await layer(line).first().click();
        await expect(right).toBeVisible();
        await shoot(page, `element-${name}`);
      }
      await layer(/^Titre · Trois cafés/).click();
      await layer(/^Titre · Torréfié/).click({ modifiers: ["Shift"] });
      await shoot(page, "element-plusieurs");
      await left.getByRole("searchbox").fill("bouton");
      await shoot(page, "calques-recherche");
    });

    test("the design of a board", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      await openBoard(page, shop, HOME_IN_VIEW);
      await page
        .getByRole("button", { name: t("fr", "boards.board.layers.open"), exact: true })
        .click();
      const left = page.getByRole("region", { name: t("fr", "boards.board.layers.panel") });
      const tab = (key: string) =>
        left.getByRole("tab", { name: t("fr", `boards.board.layers.${key}`) });
      await tab("components").click();
      await shoot(page, "composants");
      await tab("tokens.title").click();
      await shoot(page, "jetons");
      const changed = (name: string, value: string) =>
        left.getByRole("button", { name: `${name}, ${value}`, exact: true });
      await left.getByRole("button", { name: "nuit", exact: true }).click();
      await changed("creme", "#24130c").click();
      const value = page.getByRole("textbox", {
        name: t("fr", "design.tokens.value").replace("{name}", "creme"),
      });
      await value.fill("#123524");
      await shoot(page, "jetons-valeur");
      await page.keyboard.press("Escape");
      await shoot(page, "jetons-effet");
      await page.goto(`/fr/tableaux/${shop.boardId}/releve`);
      await page.getByRole("button", { name: t("fr", "design.survey.effect.open") }).click();
      await expect(page.getByRole("dialog").locator("iframe").last()).toBeVisible();
      await shoot(page, "releve-effet");
    });

    test("a component and a token, from the board and back", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      // Its home uses the button by its tag.
      await put(shop.agent, `/api/v1/boards/${shop.boardId}/screens/accueil.html`, {
        html: HOME.replace(
          /<a class="bouton"[^>]*>(.*?)<\/a>/,
          '<cb-bouton style="justify-self:start">$1</cb-bouton>',
        ),
        base: createHash("sha256").update(HOME).digest("hex"),
      });
      await openBoard(page, shop, HOME_IN_VIEW);
      await page
        .getByRole("button", { name: t("fr", "boards.board.layers.open"), exact: true })
        .click();
      const left = page.getByRole("region", { name: t("fr", "boards.board.layers.panel") });
      const element = page.getByRole("region", { name: t("fr", "boards.board.element.panel") });
      const sheet = page.getByRole("region", {
        name: t("fr", "design.component.sheet").replace("{name}", "Bouton"),
      });
      const tab = (key: string) =>
        left.getByRole("tab", { name: t("fr", `boards.board.layers.${key}`) });
      await tab("components").click();
      await left.getByRole("button", { name: /^Bouton, / }).click();
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("combobox").first()).toBeVisible();
      await shoot(page, "fiche-composant");
      // An element picked takes its place, and one use leads back to it.
      await select(page, shop.home);
      await tab("title").click();
      await left
        .getByRole("treeitem", { name: /^\S+ · Choisir mon café/ })
        .first()
        .click();
      await expect(element).toBeVisible();
      await expect(sheet).toHaveCount(0);
      await shoot(page, "fiche-usage");
      await element.getByRole("button", { name: t("fr", "design.component.open") }).click();
      await expect(sheet).toBeVisible();
      await expect(element).toHaveCount(0);
      // A value said by a token opens that token.
      await tab("title").click();
      await left
        .getByRole("treeitem", { name: /^Titre · Trois cafés/ })
        .first()
        .click();
      await element
        .getByRole("button", {
          name: t("fr", "boards.board.element.tokens").replace(
            "{name}",
            t("fr", "boards.board.element.properties.color"),
          ),
        })
        .click();
      await shoot(page, "jeton-menu");
      await page.getByRole("menuitem", { name: /partout$/ }).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(
        page.getByRole("textbox", {
          name: t("fr", "design.tokens.value").replace("{name}", "encre"),
        }),
      ).toBeVisible();
      await shoot(page, "jeton-ouvert");
    });

    test("a board started from a kit", async ({ page, signUp }) => {
      const account = await signUp({ name: "Camille Roux", organization: "Studio Rivage" });
      const kitted = await seedEmpty(page, account.organization?.id ?? "");
      await page.goto(`/fr/tableaux/${kitted.boardId}`);
      await page
        .getByRole("button", { name: t("fr", "boards.board.layers.open"), exact: true })
        .click();
      const left = page.getByRole("region", { name: t("fr", "boards.board.layers.panel") });
      await left.getByRole("tab", { name: t("fr", "boards.board.layers.components") }).click();
      const open = left.getByRole("button", { name: t("fr", "design.kits.open") });
      await expect(open).toBeVisible();
      // The card of a new board's empty page offers it too.
      const offers = page.getByRole("button", { name: t("fr", "design.kits.open") });
      await expect(offers).toHaveCount(2);
      await shoot(page, "kit-vide");
      await open.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("radio", { name: t("fr", "design.kits.names.paper") }).click();
      await shoot(page, "kit-choix");
      await dialog.getByRole("button", { name: t("fr", "design.kits.start") }).click();
      await expect(dialog).toHaveCount(0);
      await expect(left.getByRole("button", { name: /^Bouton, / })).toBeVisible();
      await shoot(page, "kit-pose");
    });

    test("components taken from another board", async ({ page, signUp }) => {
      const account = await signUp({ name: "Camille Roux", organization: "Studio Rivage" });
      const organizationId = account.organization?.id ?? "";
      const shop = await seedShop(page, organizationId);
      const project = await apiWrite(page, organizationId, "/api/v1/projects", {
        name: "Carte cadeau",
        logo: { color: "#2f5d50" },
      });
      const board = await apiWrite(page, organizationId, `/api/v1/projects/${project.id}/boards`, {
        name: "Page d'achat",
      });
      const left = page.getByRole("region", { name: t("fr", "boards.board.layers.panel") });
      const components = () =>
        left.getByRole("tab", { name: t("fr", "boards.board.layers.components") }).click();
      await page.goto(`/fr/tableaux/${board.id}`);
      await page
        .getByRole("button", { name: t("fr", "boards.board.layers.open"), exact: true })
        .click();
      await components();
      const open = left.getByRole("button", { name: t("fr", "design.library.open") });
      await expect(open).toBeVisible();
      await shoot(page, "bibliotheque-vide");
      await open.click();
      const dialog = page.getByRole("dialog");
      // The whole tile is the checkbox's label.
      await dialog.getByRole("listitem").filter({ hasText: "Carte cafe" }).click();
      await dialog.getByRole("listitem").filter({ hasText: "Bouton" }).click();
      await expect(dialog.getByRole("checkbox", { name: "Bouton" })).toBeChecked();
      await shoot(page, "bibliotheque-choix");
      await dialog.getByRole("button", { name: /^Prendre 2/ }).click();
      await expect(left.getByRole("button", { name: /^Bouton, / })).toBeVisible();
      await shoot(page, "bibliotheque-prise");
      // Written again on its own board, and the card on both.
      const agent = await folderOf(page, organizationId, project.id, "Claude Code");
      const again = (sender: APIRequestContext, boardId: string, name: string, html: string) => {
        const was = PARTS[name as keyof typeof PARTS];
        const base = createHash("sha256").update(was).digest("hex");
        return put(sender, `/api/v1/boards/${boardId}/parts/${name}.html`, { html, base });
      };
      const card = PARTS["carte-cafe"];
      await again(
        shop.agent,
        shop.boardId,
        "bouton",
        PARTS.bouton.replace("18px 32px", "22px 44px"),
      );
      await again(shop.agent, shop.boardId, "carte-cafe", card.replace("14,50", "13,90"));
      await again(agent, board.id, "carte-cafe", card.replace("Jasmin", "Citron"));
      // The panel is found open again.
      await page.reload();
      await components();
      await left.getByRole("button", { name: t("fr", "design.library.changes.open") }).click();
      await shoot(page, "bibliotheque-originaux");
    });

    test("proposals", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      const propose = async (data: object) => {
        const answer = await shop.agent.post(`/api/v1/boards/${shop.boardId}/proposals`, { data });
        expect(answer.ok(), `POST proposals: ${answer.status()} ${await answer.text()}`).toBe(true);
        return (await answer.json()).data as { id: string; revision: number };
      };
      const decide = async (one: { id: string; revision: number }, state: string, reason: string) =>
        expect(
          (
            await page.request.put(`/api/v1/proposals/${one.id}/decision`, {
              data: { state, reason },
              headers: { origin: new URL(page.url()).origin, "if-match": `"${one.revision}"` },
            })
          ).status(),
        ).toBe(200);
      await propose({
        screen: "accueil.html",
        name: "Le jour de livraison d'abord",
        note: "Le titre répond à la première question : quand est-ce que ça arrive ?",
        content: [{ element: ".hero h1", text: "Commandé avant mardi, chez vous jeudi." }],
      });
      await propose({
        screen: "accueil.html",
        name: "Torréfaction sombre",
        note: "Un fond brun pour que la photo et le bouton ressortent.",
        mood: {
          "--creme": "#24130c",
          "--papier": "#38211a",
          "--encre": "#fbf1e6",
          "--ecorce": "#d6bda9",
          "--braise": "#c9500f",
        },
        layout: [
          {
            element: ".hero h1",
            html: '<h1 style="color:var(--encre)">Torréfié ce matin, chez vous jeudi.</h1>',
          },
        ],
      });
      const discarded = await propose({
        screen: "accueil.html",
        name: "Sans photo",
        content: [{ element: ".hero h1", text: "Le café de la semaine." }],
        layout: [{ element: ".hero img", html: "" }],
      });
      await decide(discarded, "discarded", "Sans le sachet, on ne comprend pas ce qu'on achète.");
      const kept = await propose({
        screen: "fiche.html",
        name: "Bouton plus précis",
        content: [{ element: ".bouton", text: "Ajouter, 14,50 €" }],
      });
      await decide(kept, "kept", "Le prix sur le bouton évite de le chercher.");

      for (const [name, zoom] of [
        ["loin", 0.2],
        ["moyen", 0.45],
        ["pres", 1],
      ] as const) {
        await openBoard(page, shop, { x: 700, y: zoom === 1 ? 320 : 560, zoom });
        await expect(page.getByRole("button", { name: /^B, Torréfaction/ })).toBeVisible();
        await shoot(page, `propositions-lettres-${name}`);
      }
      await openBoard(page, shop, { x: 860, y: 540, zoom: 0.6 });
      await page.getByRole("button", { name: /^B, Torréfaction/ }).click();
      await shoot(page, "propositions-b-montree");
      await page
        .getByRole("button", { name: /^Propositions/ })
        .first()
        .click();
      const panel = page.getByRole("region", { name: t("fr", "proposals.board.list") });
      await expect(panel).toBeVisible();
      await shoot(page, "propositions-panneau-choisie");
      await panel.getByRole("button", { name: /^B, Torréfaction/ }).click();
      await panel.getByText(/^Écartées/).click();
      await shoot(page, "propositions-panneau");
      await panel
        .getByRole("button", { name: t("fr", "proposals.board.compare") })
        .first()
        .click();
      const compared = page.getByRole("dialog");
      await expect(compared).toBeVisible();
      await shoot(page, "comparer-cote-a-cote");
      await compared.getByRole("button", { name: /^Garder B/ }).click();
      await expect(page.getByLabel(t("fr", "proposals.decide.why"))).toBeVisible();
      await shoot(page, "comparer-pourquoi");
      await page.keyboard.press("Escape");
      await compared.getByRole("tab", { name: t("fr", "proposals.compare.laid") }).click();
      await shoot(page, "comparer-superpose");
      await compared.getByRole("tab", { name: t("fr", "proposals.compare.differences") }).click();
      await shoot(page, "comparer-differences");
      await compared.getByRole("tab", { name: t("fr", "proposals.compare.mix") }).click();
      await compared
        .getByRole("group", { name: t("fr", "proposals.mix.mood") })
        .getByRole("button", { name: /^B, / })
        .click();
      await shoot(page, "comparer-melange");
      await page.keyboard.press("Escape");
      await panel.getByRole("button", { name: t("fr", "proposals.board.decisions") }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await shoot(page, "decisions");

      const made = await page.request.post(`/api/v1/boards/${shop.boardId}/proposal-links`, {
        data: { name: "Hélène Marchand", places: [shop.home], days: 7 },
        headers: { origin: new URL(page.url()).origin, "idempotency-key": crypto.randomUUID() },
      });
      expect(made.status(), await made.text()).toBe(201);
      const { token } = (await made.json()).data as { token: string };
      for (const [name, viewport] of [
        ["client", { width: 1440, height: 900 }],
        ["telephone-client", PHONE],
      ] as const) {
        await page.setViewportSize(viewport);
        await page.goto(`/fr/avis/${token}`);
        await expect(page.locator("iframe").first()).toBeVisible({ timeout: 30_000 });
        await shoot(page, name);
        const second = page.getByRole("radio").nth(1);
        await second.click();
        await expect(second).toBeChecked();
        await shoot(page, `${name}-choisie`);
      }
    });

    test("comments held by an element", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      const remark = async (screen: string, x: number, y: number, body: string) => {
        const answer = await page.request.post(`/api/v1/screens/${screen}/threads`, {
          data: { x, y, body },
          headers: { origin: new URL(page.url()).origin },
        });
        expect(answer.status(), await answer.text()).toBe(201);
      };
      const home = await boxIn(page, shop, "accueil.html", ".hero .bouton");
      const item = await boxIn(page, shop, "fiche.html", ".offre");
      await remark(
        shop.home,
        home.x,
        home.y,
        "Le bouton pourrait dire combien ça coûte, par exemple « dès 12,90 € ».",
      );
      await remark(shop.item, item.x, item.y, "À partir de 35 € ou de 40 € ? À vérifier.");
      const threads = async (): Promise<{ element: { lost: boolean } | null }[]> =>
        (await (await page.request.get(`/api/v1/boards/${shop.boardId}/threads`)).json()).data;
      await expect
        .poll(async () => (await threads()).filter(({ element }) => element).length, {
          timeout: 60_000,
        })
        .toBe(2);
      await shop.write("fiche.html", "Fiche café", product(""));
      await expect
        .poll(async () => (await threads()).filter(({ element }) => element?.lost).length)
        .toBe(1);
      for (const [name, screen, view] of [
        ["accroche", "Accueil", HOME_IN_VIEW],
        ["element-disparu", "Fiche café", ITEM_IN_VIEW],
      ] as const) {
        await openBoard(page, shop, view);
        await page
          .getByRole("button", { name: `Commentaire de Camille Roux sur ${screen}` })
          .click();
        await shoot(page, `commentaire-${name}`);
      }
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Commentaires/ }).click();
      await expect(
        page.getByRole("region", { name: t("fr", "comments.board.list") }),
      ).toBeVisible();
      await shoot(page, "commentaires-liste");
    });

    test("the player, and what a phone shows", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      const play = `/fr/tableaux/${shop.boardId}/jouer?screen=${shop.home}`;
      for (const [name, as] of [
        ["origine", ""],
        ["iphone", "&as=iphone-16"],
        ["cote-a-cote", "&as=compare"],
        ["en-vrai", "&as=window"],
      ] as const) {
        await page.goto(play + as);
        await expect(page.locator("iframe").first()).toBeVisible({ timeout: 30_000 });
        await shoot(page, `lecteur-${name}`);
      }
      await page.goto(play);
      await page
        .getByRole("group", { name: t("fr", "boards.play.drawnFor.label") })
        .getByRole("button", { name: t("fr", "boards.play.drawnFor.phone") })
        .click();
      await expect(page).toHaveURL(/as=iphone-16/);
      await shoot(page, "lecteur-bascule-mobile");
      await openBoard(page, shop, HOME_IN_VIEW);
      await page.getByRole("button", { name: t("fr", "boards.board.share"), exact: true }).click();
      await expect(page.getByText(t("fr", "boards.publications.empty"))).toBeVisible();
      await shoot(page, "partage-maquettes-vide");
      await page.getByRole("button", { name: t("fr", "boards.publications.publish") }).click();
      await page.getByLabel(t("fr", "boards.publications.form.name")).fill("Parcours d'achat");
      await shoot(page, "partage-maquettes-publier");
      await page
        .getByRole("button", { name: t("fr", "boards.publications.form.submit"), exact: true })
        .click();
      await expect(page.getByText("Parcours d'achat").first()).toBeVisible();
      await shoot(page, "partage-maquettes-liste");
      await page.setViewportSize(PHONE);
      await page.goto(`/fr/tableaux/${shop.boardId}/jouer?screen=${shop.cart}`);
      await expect(page.locator('iframe[title="Panier"]')).toBeVisible({ timeout: 30_000 });
      await shoot(page, "telephone-lecteur");
      await page.getByRole("button", { name: /Panier · / }).click();
      await expect(
        page.getByRole("dialog", { name: t("fr", "boards.play.screens.title") }),
      ).toBeVisible();
      await shoot(page, "telephone-lecteur-ecrans");
      await page.goto(`${play}&as=iphone-16`);
      await shoot(page, "telephone-lecteur-iphone");
      await page.goto(`/fr/tableaux/${shop.boardId}`);
      await expect(page.getByRole("heading", { name: "Boutique en ligne" })).toBeVisible();
      await shoot(page, "telephone-tableau");
    });

    test("the page the desktop app signs in by", async ({ page, signUp }) => {
      await signUp({ name: "Camille Roux", organization: "Studio Rivage" });
      const asked = new URLSearchParams({
        codeChallenge: "c".repeat(43),
        state: "s".repeat(43),
      });
      for (const [name, address] of [
        ["bureau-accord", `/fr/desktop/authorize?${asked}`],
        ["bureau-adresse-invalide", "/fr/desktop/authorize"],
      ] as const) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(address);
        await expect(page.getByRole("main")).toBeVisible();
        await shoot(page, name);
        await page.setViewportSize(PHONE);
        await shoot(page, `telephone-${name}`);
      }
    });
  });
}

/** The middle of an element of a screen, as a share of its size, where a remark is pinned. */
async function boxIn(page: Page, shop: Shop, path: keyof typeof PLACES, selector: string) {
  const view = path === "accueil.html" ? HOME_IN_VIEW : ITEM_IN_VIEW;
  await openBoard(page, shop, view);
  const title = path === "accueil.html" ? "Accueil" : "Fiche café";
  const element = page.frameLocator(`iframe[title="${title}"]`).locator(selector);
  return element.evaluate((one) => {
    const { x, y, width, height } = one.getBoundingClientRect();
    return { x: (x + width / 2) / innerWidth, y: (y + height / 2) / innerHeight };
  });
}
