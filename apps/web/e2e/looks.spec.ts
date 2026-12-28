import { createHash } from "node:crypto";
import { join } from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { type Account, expect, test } from "./fixtures";
import { apiWrite, t } from "./helpers";
import { withLocalAgents } from "./local-agents";
import { folderOf, joinBoard, put, rewrite } from "./seed-screens";
import {
  CART,
  HOME,
  HOME_IN_VIEW,
  IN_HAND,
  ITEM_IN_VIEW,
  LOOKS,
  openBoard,
  PARTS,
  type PLACES,
  picturesIn,
  product,
  type Shop,
  seedEmpty,
  seedJourneys,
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
        .getByRole("button", { name: t("en", "boards.board.layers.open"), exact: true })
        .click();
      const left = page.getByRole("region", { name: t("en", "boards.board.layers.panel") });
      await expect(left).toBeVisible();
      await shoot(page, "calques-page");
      for (const name of [/Accueil$/, /Fiche café$/])
        await left.getByRole("treeitem", { name }).click({ modifiers: ["Shift"] });
      const look = page.getByRole("region", { name: t("en", "boards.board.style.label") });
      await expect(look).toBeVisible();
      await shoot(page, "reglages-plusieurs");
      await page
        .getByRole("button", { name: t("en", "boards.board.tools.rectangle"), exact: true })
        .click();
      await shoot(page, "reglages-forme");
      await openBoard(page, shop, HOME_IN_VIEW);
      await select(page, shop.home);
      const layer = (name: RegExp) => left.getByRole("treeitem", { name });
      const right = page.getByRole("region", { name: t("en", "boards.board.element.panel") });
      await expect(layer(/^Title · Torréfié/)).toBeVisible();
      await shoot(page, "calques-ecran");
      for (const [name, line] of [
        ["texte", /^Title · Torréfié/],
        ["bouton", /^\S+ · Choisir mon café/],
        ["image", /^Image · Un sachet/],
        ["bloc", /^Section · /],
      ] as const) {
        await layer(line).first().click();
        await expect(right).toBeVisible();
        await shoot(page, `element-${name}`);
      }
      await layer(/^Title · Trois cafés/).click();
      await layer(/^Title · Torréfié/).click({ modifiers: ["Shift"] });
      await shoot(page, "element-plusieurs");
      await left.getByRole("searchbox").fill("bouton");
      await shoot(page, "calques-recherche");
    });

    test("the library beside a board", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      await openBoard(page, shop, { x: 1300, y: 900, zoom: 0.35 });
      const name = t("en", "boards.board.library.title");
      const open = page.getByRole("button", { name, exact: true });
      await open.click();
      const panel = page.getByRole("region", { name, exact: true });
      const cards = panel.locator("[data-reference]");
      await expect(cards.first()).toBeVisible();
      await panel.getByRole("searchbox").fill("one quiet object");
      await shoot(page, "library");
      await cards.nth(1).hover();
      await shoot(page, "library-hover");
      const box = await cards.first().boundingBox();
      if (!box) throw new Error("no card");
      await page.mouse.move(box.x + 60, box.y + 60);
      await page.mouse.down();
      await page.mouse.move(900, 650, { steps: 8 });
      await shoot(page, "library-drag");
      await page.mouse.up();
      await shoot(page, "library-dropped");
      await cards.nth(1).click();
      await shoot(page, "library-opened");
      await page.setViewportSize(PHONE);
      await page.goto(`/boards/${shop.boardId}`);
      await open.click();
      await expect(page.getByRole("dialog").locator("[data-reference]").first()).toBeVisible();
      await shoot(page, "library-phone");
    });

    test("the agent of this machine, asked on the board", async ({ page, signUp }) => {
      const agent = await withLocalAgents(page);
      const shop = await opened(page, signUp);
      await openBoard(page, shop, HOME_IN_VIEW);
      await shoot(page, "ask-bar");
      const name = t("en", "boards.board.ask.open", { agent: "Claude Code" });
      await page.getByRole("button", { name }).click();
      const field = page.getByRole("textbox", { name: t("en", "boards.board.ask.words") });
      await expect(field).toBeFocused();
      await shoot(page, "ask-open");
      await field.fill("Give the coffee a real kitchen, morning light");
      await page.getByRole("button", { name: t("en", "boards.board.ask.plus.open") }).click();
      const plus = page.getByRole("dialog", { name: t("en", "boards.board.ask.plus.open") });
      await plus.getByRole("button", { name: "github" }).click();
      await shoot(page, "ask-plus");
      await plus.getByRole("searchbox").fill("example.com");
      await shoot(page, "ask-plus-link");
      await page.keyboard.press("Enter");
      await field.press("Enter");
      await agent.tell(shop.boardId, [{ kind: "did", tool: "write", screens: ["accueil.html"] }]);
      await shoot(page, "ask-draws");
      await agent.tell(
        shop.boardId,
        [
          {
            kind: "said",
            text: "The light comes from the left, as in their references.",
            thought: true,
          },
          { kind: "did", tool: "write", screens: ["accueil.html"] },
          { kind: "said", text: "The hero now sits in a morning kitchen." },
          { kind: "ended", fault: null },
        ],
        false,
      );
      await shoot(page, "ask-done");
      const talk = t("en", "boards.board.ask.talk.show");
      await page.getByRole("button", { name: talk }).click();
      await shoot(page, "ask-talk");
    });

    test("the design of a board", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      await openBoard(page, shop, HOME_IN_VIEW);
      await page
        .getByRole("button", { name: t("en", "boards.board.layers.open"), exact: true })
        .click();
      const left = page.getByRole("region", { name: t("en", "boards.board.layers.panel") });
      const tab = (key: string) =>
        left.getByRole("tab", { name: t("en", `boards.board.layers.${key}`) });
      await tab("components").click();
      await shoot(page, "composants");
      await tab("tokens.title").click();
      await shoot(page, "jetons");
      const changed = (name: string, value: string) =>
        left.getByRole("button", { name: `${name}, ${value}`, exact: true });
      await left.getByRole("button", { name: "nuit", exact: true }).click();
      await changed("creme", "#24130c").click();
      const value = page.getByRole("textbox", {
        name: t("en", "design.tokens.value").replace("{name}", "creme"),
      });
      await value.fill("#123524");
      await shoot(page, "jetons-valeur");
      await page.keyboard.press("Escape");
      await shoot(page, "jetons-effet");
      await page.goto(`/boards/${shop.boardId}/survey`);
      await page.getByRole("button", { name: t("en", "design.survey.effect.open") }).click();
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
        .getByRole("button", { name: t("en", "boards.board.layers.open"), exact: true })
        .click();
      const left = page.getByRole("region", { name: t("en", "boards.board.layers.panel") });
      const element = page.getByRole("region", { name: t("en", "boards.board.element.panel") });
      const sheet = page.getByRole("region", {
        name: t("en", "design.component.sheet").replace("{name}", "Bouton"),
      });
      const tab = (key: string) =>
        left.getByRole("tab", { name: t("en", `boards.board.layers.${key}`) });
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
      await element.getByRole("button", { name: t("en", "design.component.open") }).click();
      await expect(sheet).toBeVisible();
      await expect(element).toHaveCount(0);
      // A value said by a token opens that token.
      await tab("title").click();
      await left
        .getByRole("treeitem", { name: /^Title · Trois cafés/ })
        .first()
        .click();
      await element
        .getByRole("button", {
          name: t("en", "boards.board.element.tokens").replace(
            "{name}",
            t("en", "boards.board.element.properties.color"),
          ),
        })
        .click();
      await shoot(page, "jeton-menu");
      await page.getByRole("menuitem", { name: /everywhere$/ }).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(
        page.getByRole("textbox", {
          name: t("en", "design.tokens.value").replace("{name}", "encre"),
        }),
      ).toBeVisible();
      await shoot(page, "jeton-ouvert");
    });

    test("a board started from a kit", async ({ page, signUp }) => {
      const account = await signUp({ name: "Camille Roux", organization: "Studio Rivage" });
      const kitted = await seedEmpty(page, account.organization?.id ?? "");
      await page.goto(`/boards/${kitted.boardId}`);
      await page
        .getByRole("button", { name: t("en", "boards.board.layers.open"), exact: true })
        .click();
      const left = page.getByRole("region", { name: t("en", "boards.board.layers.panel") });
      await left.getByRole("tab", { name: t("en", "boards.board.layers.components") }).click();
      const open = left.getByRole("button", { name: t("en", "design.kits.open") });
      await expect(open).toBeVisible();
      // The card of a new board's empty page offers it too.
      const offers = page.getByRole("button", { name: t("en", "design.kits.open") });
      await expect(offers).toHaveCount(2);
      await shoot(page, "kit-vide");
      await open.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("radio", { name: t("en", "design.kits.names.paper") }).click();
      await shoot(page, "kit-choix");
      await dialog.getByRole("button", { name: t("en", "design.kits.start") }).click();
      await expect(dialog).toHaveCount(0);
      await expect(left.getByRole("button", { name: /^Button, / })).toBeVisible();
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
      const left = page.getByRole("region", { name: t("en", "boards.board.layers.panel") });
      const components = () =>
        left.getByRole("tab", { name: t("en", "boards.board.layers.components") }).click();
      await page.goto(`/boards/${board.id}`);
      await page
        .getByRole("button", { name: t("en", "boards.board.layers.open"), exact: true })
        .click();
      await components();
      const open = left.getByRole("button", { name: t("en", "design.library.open") });
      await expect(open).toBeVisible();
      await shoot(page, "bibliotheque-vide");
      await open.click();
      const dialog = page.getByRole("dialog");
      // The whole tile is the checkbox's label.
      await dialog.getByRole("listitem").filter({ hasText: "Carte cafe" }).click();
      await dialog.getByRole("listitem").filter({ hasText: "Bouton" }).click();
      await expect(dialog.getByRole("checkbox", { name: "Bouton" })).toBeChecked();
      await shoot(page, "bibliotheque-choix");
      await dialog.getByRole("button", { name: /^Take 2/ }).click();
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
      await left.getByRole("button", { name: t("en", "design.library.changes.open") }).click();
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
        .getByRole("button", { name: /^Proposals/ })
        .first()
        .click();
      const panel = page.getByRole("region", { name: t("en", "proposals.board.list") });
      await expect(panel).toBeVisible();
      await shoot(page, "propositions-panneau-choisie");
      await panel.getByRole("button", { name: /^B, Torréfaction/ }).click();
      await panel.getByText(/^Discarded \(/).click();
      await shoot(page, "propositions-panneau");
      await panel
        .getByRole("button", { name: t("en", "proposals.board.compare") })
        .first()
        .click();
      const compared = page.getByRole("dialog");
      await expect(compared).toBeVisible();
      await shoot(page, "comparer-cote-a-cote");
      await compared.getByRole("button", { name: /^Keep B/ }).click();
      await expect(page.getByLabel(t("en", "proposals.decide.why"))).toBeVisible();
      await shoot(page, "comparer-pourquoi");
      await page.keyboard.press("Escape");
      await compared.getByRole("tab", { name: t("en", "proposals.compare.laid") }).click();
      await shoot(page, "comparer-superpose");
      await compared.getByRole("tab", { name: t("en", "proposals.compare.differences") }).click();
      await shoot(page, "comparer-differences");
      await compared.getByRole("tab", { name: t("en", "proposals.compare.mix") }).click();
      await compared
        .getByRole("group", { name: t("en", "proposals.mix.mood") })
        .getByRole("button", { name: /^B, / })
        .click();
      await shoot(page, "comparer-melange");
      await page.keyboard.press("Escape");
      await panel.getByRole("button", { name: t("en", "proposals.board.decisions") }).click();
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
        await page.goto(`/opinion/${token}`);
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
        await page.getByRole("button", { name: `Comment by Camille Roux on ${screen}` }).click();
        await shoot(page, `commentaire-${name}`);
      }
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Comments/ }).click();
      await expect(
        page.getByRole("region", { name: t("en", "comments.board.list") }),
      ).toBeVisible();
      await shoot(page, "commentaires-liste");
    });

    test("the player, and what a phone shows", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      const play = `/boards/${shop.boardId}/play?screen=${shop.home}`;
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
      await page.goto(`${play}&as=screen`);
      await page
        .getByRole("group", { name: t("en", "boards.play.drawnFor.label") })
        .getByRole("button", { name: t("en", "boards.play.drawnFor.phone") })
        .click();
      await expect(page).toHaveURL(/as=iphone-16/);
      await shoot(page, "lecteur-bascule-mobile");
      await openBoard(page, shop, HOME_IN_VIEW);
      await page.getByRole("button", { name: t("en", "boards.board.share"), exact: true }).click();
      await expect(page.getByText(t("en", "boards.publications.empty"))).toBeVisible();
      await shoot(page, "partage-maquettes-vide");
      await page.getByRole("button", { name: t("en", "boards.publications.publish") }).click();
      await page.getByLabel(t("en", "boards.publications.form.name")).fill("Parcours d'achat");
      await shoot(page, "partage-maquettes-publier");
      await page
        .getByRole("button", { name: t("en", "boards.publications.form.submit"), exact: true })
        .click();
      await expect(page.getByText("Parcours d'achat").first()).toBeVisible();
      await shoot(page, "partage-maquettes-liste");
      await page.setViewportSize(PHONE);
      await page.goto(`/boards/${shop.boardId}/play?screen=${shop.cart}`);
      await expect(page.locator('iframe[title="Panier"]')).toBeVisible({ timeout: 30_000 });
      await shoot(page, "telephone-lecteur");
      await page.getByRole("button", { name: /Panier · / }).click();
      await expect(
        page.getByRole("dialog", { name: t("en", "boards.play.screens.title") }),
      ).toBeVisible();
      await shoot(page, "telephone-lecteur-ecrans");
      await page.goto(`${play}&as=iphone-16`);
      await shoot(page, "telephone-lecteur-iphone");
      await page.goto(`/boards/${shop.boardId}`);
      await expect(page.getByRole("heading", { name: "Boutique en ligne" })).toBeVisible();
      await shoot(page, "telephone-tableau");
    });

    test("every prototype of a page, from Play", async ({ page, signUp }) => {
      const account = await signUp({ name: "Camille Roux", organization: "Studio Rivage" });
      const board = await seedJourneys(page, account.organization?.id ?? "");
      await page.goto(`/boards/${board.boardId}`);
      const play = page.getByRole("button", { name: t("en", "boards.play.open"), exact: true });
      await play.click();
      await expect(page.getByRole("button", { name: /^Browse/ })).toBeVisible();
      await shoot(page, "lecteur-choix");
      await page.getByRole("button", { name: t("en", "boards.play.beside.open") }).click();
      const beside = page.getByRole("region", { name: t("en", "boards.play.beside.title") });
      const sachet = beside.frameLocator("iframe:not(.invisible)").getByRole("link").first();
      await expect(sachet).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1_500);
      await shoot(page, "lecteur-cote-tableau");
      await sachet.click();
      await expect(page).toHaveURL(new RegExp(`screen=${board.screens["panier.html"]}`));
      await page.waitForTimeout(1_500);
      await shoot(page, "lecteur-cote-tableau-suivant");
      await page.setViewportSize(PHONE);
      await page.goto(`/boards/${board.boardId}`);
      await play.click();
      await expect(page.getByRole("button", { name: /^Browse/ })).toBeAttached();
      await shoot(page, "telephone-lecteur-choix");
    });

    test("what is said of a prototype, and what it was", async ({ page, signUp }) => {
      test.setTimeout(180_000);
      const account = await signUp({ name: "Léa Martin", organization: "Studio Rivage" });
      const organizationId = account.organization?.id ?? "";
      const board = await seedJourneys(page, organizationId);
      const { boardId, pageId, agent } = board;
      const sachet = board.screens["sachet.html"] ?? "";
      const write = (path: string, data: unknown) => apiWrite(page, organizationId, path, data);
      const name = (called: string) =>
        write(`/api/v1/boards/${boardId}/versions`, { name: called });
      const say = (x: number, y: number, body: string) =>
        write(`/api/v1/screens/${sachet}/threads`, { x, y, body });
      const change = (edit: (html: string) => string) =>
        rewrite(agent, boardId, "sachet.html", edit(IN_HAND["sachet.html"]));
      await change((html) => html.replace("Yirgacheffe", "Notre café"));
      await name("Version 1");
      await change((html) => html.replace("14,50 €", "16,00 €"));
      await name("Version 2");
      const date = await say(0.25, 0.53, "Where is the delivery date?");
      await change((html) => html.replace("pêche blanche.", "pêche blanche. Chez toi jeudi."));
      await name("Version 3");
      await write(`/api/v1/threads/${date.id}/resolve`, {});
      await say(0.8, 0.3, "Can we see the beans closer?");
      const play = `/boards/${boardId}/play?page=${pageId}&screen=${sachet}`;
      await page.goto(play);
      const link = page.frameLocator("iframe:not(.invisible)").first().getByRole("link").first();
      await expect(link).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: t("en", "boards.play.versions.label") }).click();
      await page.getByRole("button", { name: t("en", "boards.play.comment"), exact: true }).click();
      const over = page.getByRole("button", { name: /^Comment on / });
      const box = await over.boundingBox();
      if (!box) throw new Error("no page to press");
      await over.click({ position: { x: box.width * 0.36, y: box.height * 0.6 } });
      await page
        .getByRole("textbox", { name: t("en", "comments.board.field") })
        .fill("Can the price be bigger? I missed it.");
      await page.waitForTimeout(1_000);
      await shoot(page, "lecteur-commentaires");
      await page.keyboard.press("Escape");
      const film = page.getByRole("list", { name: t("en", "boards.play.versions.label") });
      await film.getByRole("button", { name: /^Version 2/ }).click();
      await expect(page).toHaveURL(/version=/);
      await page.waitForTimeout(1_500);
      await shoot(page, "lecteur-version");
      await page.goto(`/boards/${boardId}?page=${pageId}&beside=1&screen=${sachet}`);
      const beside = page.getByRole("region", { name: t("en", "boards.play.beside.title") });
      await beside
        .getByRole("button", { name: t("en", "boards.play.comment"), exact: true })
        .click();
      await beside
        .getByRole("button", { name: /^Comment by / })
        .first()
        .click();
      await page.waitForTimeout(1_500);
      await shoot(page, "lecteur-cote-commentaires");
      await page.setViewportSize(PHONE);
      await page.goto(play);
      await expect(link).toBeVisible({ timeout: 30_000 });
      await shoot(page, "telephone-lecteur-clair");
    });

    test("who plays the prototype, seen from the board", async ({ page, signUp, newContext }) => {
      const account = await signUp({ name: "Camille Roux", organization: "Studio Rivage" });
      const organizationId = account.organization?.id ?? "";
      const shop = await seedShop(page, organizationId);
      const context = await newContext();
      const julian = await context.newPage();
      const { email } = await signUp({ name: "Julian Renault", organization: null }, context);
      await joinBoard(page, organizationId, shop.boardId, { page: julian, email });
      const link = `/api/v1/boards/${shop.boardId}/public-link`;
      const { token } = await apiWrite(page, organizationId, link, { enabled: true }, "PUT");
      const visitor = await (await newContext()).newPage();
      await openBoard(page, shop, { x: 1795, y: 560, zoom: 0.35 });
      await julian.goto(`/boards/${shop.boardId}/play?screen=${shop.item}`);
      await visitor.goto(`/shared/${token}/play?screen=${shop.home}`);
      await expect(page.locator("[data-played-by]")).toHaveCount(2, { timeout: 15_000 });
      const avatar = page.getByRole("button", { name: /^Julian Renault is playing/ });
      await avatar.hover();
      await shoot(page, "maquette-jouee");
      await avatar.click();
      await shoot(page, "maquette-jouee-suivie");
      await julian
        .frameLocator('iframe[title="Fiche café"]')
        .getByRole("link", { name: "Ajouter au panier" })
        .click();
      await expect(page.locator(`[data-played="${shop.cart}"]`)).toBeInViewport();
      await shoot(page, "maquette-jouee-ecran-suivant");
    });

    test("the view on its way to what an agent writes", async ({ page, signUp }) => {
      const shop = await opened(page, signUp);
      // Its clock is held, then turned by hand: each picture is an instant of the same way.
      await page.clock.install();
      await openBoard(page, shop, HOME_IN_VIEW);
      await page.waitForTimeout(4_000);
      await page.clock.pauseAt(new Date(Date.now() + 60_000));
      const shot = (name: string) =>
        page.screenshot({ path: join(LOOKS, `camera-agent-${name}-${theme}.png`) });
      await shot("00-avant");
      await put(shop.agent, `/api/v1/boards/${shop.boardId}/screens/panier.html`, {
        html: CART.replace("</body>", "<p>Livraison offerte</p></body>"),
        base: createHash("sha256").update(CART).digest("hex"),
      });
      const marked = page.locator("[data-written=agent]");
      for (let n = 0; n < 100 && (await marked.count()) === 0; n++) {
        await page.clock.runFor(16);
        await page.waitForTimeout(50);
      }
      await expect(marked).not.toHaveCount(0);
      // The writes gather, then the view leaves.
      await page.clock.runFor(448);
      for (let n = 1; n <= 12; n++) {
        await page.clock.runFor(128);
        await page.waitForTimeout(150);
        await shot(String(n).padStart(2, "0"));
      }
    });

    test("the page the desktop app signs in by", async ({ page, signUp }) => {
      await signUp({ name: "Camille Roux", organization: "Studio Rivage" });
      const asked = new URLSearchParams({
        codeChallenge: "c".repeat(43),
        state: "s".repeat(43),
      });
      for (const [name, address] of [
        ["bureau-accord", `/desktop/authorize?${asked}`],
        ["bureau-adresse-invalide", "/desktop/authorize"],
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
