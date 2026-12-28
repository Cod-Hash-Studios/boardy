import { expect, test } from "./fixtures";
import {
  apiWrite,
  expectAccessible,
  expectFitsPhone,
  expectScreenInBothThemes,
  t,
} from "./helpers";
import { html, put, rewrite, seedScreens } from "./seed-screens";
import { PHONE } from "./viewports";

/** A site's page as one is built: a hero by the window's height, a bar that sticks, a section that comes in. */
const SITE = `<style>
  .bar{position:sticky;top:0;height:40px;background:#111;color:#fff}
  .hero{height:100vh;background:#dfe7ff}
  .far{height:100vh;background:#ffe9d6}
</style>
<div class="bar">Pomelo</div><div class="hero"></div><section class="far" id="far">Plus bas</section>
<button type="button" id="lock">Prendre le pointeur</button>
<button type="button" id="escape">S'échapper</button>
<script>
new IntersectionObserver((entries) => {
  for (const entry of entries) if (entry.isIntersecting) entry.target.dataset.seen = "1";
}, { threshold: 0.5 }).observe(document.getElementById("far"));
const said = (name, value) => { document.body.dataset[name] = value; };
document.getElementById("lock").onclick = () => {
  Promise.resolve(document.body.requestPointerLock()).then(() => said("lock", "taken"), (error) => said("lock", error.name));
};
document.getElementById("escape").onclick = () => {
  const tried = [];
  try { top.location.href = "https://example.com/"; tried.push("top"); } catch { tried.push("top refused"); }
  // Refused with nothing in Chrome, with an error in Firefox.
  try { tried.push(window.open("https://example.com/") ? "popup" : "popup refused"); } catch { tried.push("popup refused"); }
  try { localStorage.setItem("a", "1"); tried.push("storage"); } catch { tried.push("storage refused"); }
  try { void parent.document.title; tried.push("parent"); } catch { tried.push("parent refused"); }
  said("escape", tried.join(", "));
};
</script>`;

const NAV = '<boardy-part src="parts/nav.html"></boardy-part>';

test("PRO-07: run for real, a screen has the whole window and scrolls as a site, and gets out of nothing", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const computer = { w: 1280, h: 800 };
  const site = await seeded.write("site.html", "Site", 1000, "panier.html", SITE, computer);
  await page.goto(`/boards/${seeded.boardId}/play?screen=${site.id}&as=screen`);
  const frame = page.locator('iframe[title="Site"]');
  const inside = page.frameLocator('iframe[title="Site"]');
  const allowed = () =>
    inside.locator("body").evaluate(() => ({ fullscreen: document.fullscreenEnabled }));
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  expect(await allowed()).toEqual({ fullscreen: false });
  await inside.locator("#lock").click();
  await expect(inside.locator("body")).toHaveAttribute("data-lock", "SecurityError");

  await page.getByRole("button", { name: t("en", "boards.play.run") }).click();
  await expect(page).toHaveURL(/as=window/);
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-pointer-lock");
  const window = page.viewportSize();
  if (!window) throw new Error("no viewport");
  expect(await frame.boundingBox()).toEqual({ x: 0, y: 0, ...window });
  expect(await allowed()).toEqual({ fullscreen: true });
  // The page's own window: 100vh is the display's height.
  await expect(inside.locator("#far")).toHaveCSS("height", `${window.height}px`);

  // A real wheel scrolls the page itself: what sticks sticks, what comes in is told so, only then.
  await expect(inside.locator("#far")).not.toHaveAttribute("data-seen");
  await page.mouse.move(window.width / 2, window.height / 2);
  await page.mouse.wheel(0, window.height);
  await expect(inside.locator("#far")).toHaveAttribute("data-seen", "1");
  expect(await inside.locator("html").evaluate((html) => html.scrollTop)).toBeGreaterThan(0);
  expect(await inside.locator(".bar").evaluate((bar) => bar.getBoundingClientRect().top)).toBe(0);

  // What it was not given.
  await inside.locator("#escape").click();
  await expect(inside.locator("body")).toHaveAttribute(
    "data-escape",
    "top refused, popup refused, storage refused, parent refused",
  );
  await expect(page).toHaveURL(/as=window/);

  // And what it was, on the person's own press; the controls fold as the press goes in. A browser
  // with no window grants the pointer to no page: past the sandbox, that is what it answers.
  await inside.locator("#lock").click();
  await expect(inside.locator("body")).toHaveAttribute("data-lock", /^(taken|WrongDocumentError)$/);
  await expect(page.getByRole("button", { name: t("en", "boards.play.stopRun") })).toBeHidden();
  // Given back, as Escape does: a press goes nowhere else while the page holds the pointer.
  await inside.locator("body").evaluate(() => document.exitPointerLock());
  await expect
    .poll(() => inside.locator("body").evaluate(() => document.pointerLockElement === null))
    .toBe(true);

  // PRO-02 holds in a run, which goes on in the next screen; then back to the prototype.
  await inside.locator("#next").click();
  await expect(page).toHaveURL(new RegExp(`screen=${seeded.cart}&as=window`));
  // Drawn for a phone, it keeps a phone's window, in the middle of this one.
  const phone = page.locator(frameOf("Panier"));
  await expect(phone).toBeVisible();
  const { x, y, width, height } = (await phone.boundingBox()) ?? {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  };
  expect(width / height).toBeCloseTo(390 / 844, 2);
  expect(x + width / 2).toBeCloseTo(window.width / 2, 0);
  expect(y + height / 2).toBeCloseTo(window.height / 2, 0);
  await page.getByRole("button", { name: t("en", "boards.play.unfold") }).click();
  await page.getByRole("button", { name: t("en", "boards.play.stopRun") }).click();
  await expect(page).not.toHaveURL(/as=/);
});

test("PRO-08, PRO-10: a device gives the page its own window, turned, then three side by side", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await page.goto(`/boards/${seeded.boardId}/play?screen=${seeded.home}`);
  const sizeIn = (title: string) =>
    page
      .frameLocator(`iframe[title="${title}"]`)
      .locator("html")
      .evaluate(() => [innerWidth, innerHeight]);
  const choose = async (role: "menuitemradio" | "menuitemcheckbox", name: RegExp) => {
    await page.getByRole("button", { name: /^Shown in/ }).click();
    await page.getByRole(role, { name }).click();
  };
  await choose("menuitemradio", /^iPhone 16/);
  await expect(page).toHaveURL(/as=iphone-16/);
  await expect.poll(() => sizeIn("Accueil")).toEqual([393, 852]);
  await choose("menuitemcheckbox", new RegExp(t("en", "boards.play.turned")));
  await expect.poll(() => sizeIn("Accueil")).toEqual([852, 393]);
  // Whole in the player, whatever the room.
  await choose("menuitemradio", /^iPad Air/);
  await expect.poll(() => sizeIn("Accueil")).toEqual([1180, 820]);
  const window = page.viewportSize();
  const tablet = await page.locator('iframe[title="Accueil"]').boundingBox();
  if (!window || !tablet) throw new Error("no place on the display");
  expect(tablet.y).toBeGreaterThan(0);
  expect(tablet.y + tablet.height).toBeLessThan(window.height);
  expect(tablet.x + tablet.width).toBeLessThan(window.width);

  await choose("menuitemradio", new RegExp(t("en", "boards.play.compare")));
  const names = ["iphone-16", "ipad-air", "computer"] as const;
  const titled = (screen: string) =>
    names.map((id) => `${screen} · ${t("en", `boards.play.devices.${id}`)}`);
  for (const [at, title] of titled("Accueil").entries())
    await expect
      .poll(() => sizeIn(title))
      .toEqual(
        [
          [393, 852],
          [820, 1180],
          [1440, 900],
        ][at],
      );
  // The rights change with the view, both ways: held side by side, given back in one device.
  const fullscreenIn = (title: string) =>
    page
      .frameLocator(`iframe[title="${title}"]`)
      .locator("html")
      .evaluate(() => document.fullscreenEnabled);
  const [phone = ""] = titled("Accueil");
  await choose("menuitemradio", /^iPhone 16/);
  await expect.poll(() => sizeIn("Accueil")).toEqual([393, 852]);
  expect(await fullscreenIn("Accueil")).toBe(true);
  await choose("menuitemradio", new RegExp(t("en", "boards.play.compare")));
  await expect.poll(() => sizeIn(phone)).toEqual([393, 852]);
  expect(await fullscreenIn(phone)).toBe(false);
  // A link followed in one opens the next screen in the three.
  await page
    .frameLocator(`iframe[title="${titled("Accueil")[2]}"]`)
    .locator("#next")
    .click();
  for (const title of titled("Panier"))
    await expect(page.locator(`iframe[title="${title}"]`)).toBeVisible();
  await expectScreenInBothThemes(page);
});

test("PRO-04, PRO-09: on a phone, what a screen lays at its foot is above the bar, and its link is copied from the run too", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const pay =
    '<style>#pay{position:fixed;inset:auto 16px 16px;height:52px}</style><button type="button" id="pay">Payer</button>';
  const { id } = await seeded.write("payer.html", "Payer", 1000, undefined, pay);
  await page.setViewportSize(PHONE);
  await page.goto(`/boards/${seeded.boardId}/play?screen=${id}&as=screen`);
  const bar = page.getByRole("navigation", { name: t("en", "boards.play.controls") });
  const foot = async () => {
    const button = await page.frameLocator('iframe[title="Payer"]').locator("#pay").boundingBox();
    return button ? button.y + button.height : Number.POSITIVE_INFINITY;
  };
  await expect.poll(async () => (await foot()) < ((await bar.boundingBox())?.y ?? 0)).toBe(true);
  await page.getByRole("button", { name: t("en", "boards.play.run") }).click();
  await expect(bar.getByRole("button", { name: t("en", "boards.play.link.copy") })).toBeVisible();
  await expectFitsPhone(page);
});

test("PRO-09: a board's public link plays its prototype for anyone, and no longer once taken back", async ({
  page,
  account,
  newContext,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const link = async (enabled: boolean) => {
    const answer = await page.request.put(`/api/v1/boards/${seeded.boardId}/public-link`, {
      data: { enabled },
      headers: {
        origin: new URL(page.url()).origin,
        "x-organization-id": organizationId,
        "Idempotency-Key": crypto.randomUUID(),
      },
    });
    expect(answer.ok(), `PUT public-link: ${answer.status()}`).toBe(true);
    return ((await answer.json()).data as { token: string | null }).token;
  };
  const token = await link(true);
  const visitor = await (await newContext()).newPage();
  await visitor.goto(`/shared/${token}`);
  const desktop = visitor.viewportSize();
  await expectFitsPhone(visitor);
  if (desktop) await visitor.setViewportSize(desktop);
  await visitor.getByRole("link", { name: t("en", "boards.shared.play") }).click();
  await expect(visitor).toHaveURL(new RegExp(`/shared/${token}/play`));
  await expect(visitor.getByRole("figure", { name: "Accueil · 1 of 2" })).toBeVisible();
  await visitor.frameLocator('iframe[title="Accueil"]').locator("#next").click();
  await expect(visitor.getByRole("figure", { name: "Panier · 2 of 2" })).toBeVisible();
  for (const role of ["link", "button"] as const)
    for (const name of ["boards.play.comment", "boards.play.versions.label"])
      await expect(visitor.getByRole(role, { name: t("en", name) })).toHaveCount(0);
  // Its address opens the same screen, run the same way.
  await visitor.getByRole("button", { name: t("en", "boards.play.run") }).click();
  await expect(visitor).toHaveURL(new RegExp(`screen=${seeded.cart}&as=window`));
  await visitor.reload();
  await expect(visitor.locator('iframe[title="Panier"]')).toHaveAttribute(
    "sandbox",
    "allow-scripts allow-pointer-lock",
  );
  await link(false);
  const gone = await visitor.reload();
  expect(gone?.status()).toBe(404);
});

test("PRO-11, PRO-12: the map draws each link of the screens, and the start chosen on it is where the prototype opens", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await seeded.part("nav.html", '<nav><a href="panier.html">Panier</a></nav>');
  await seeded.write("compte.html", "Compte", 1000, undefined, NAV);
  await seeded.write("aide.html", "Aide", 1500);
  await page.goto(`/boards/${seeded.boardId}/play`);
  await expect(page.getByRole("figure", { name: "Accueil · 1 of 4" })).toBeVisible();
  await page.getByRole("button", { name: t("en", "boards.play.map.title") }).click();
  await expect(page).toHaveURL(/map=1/);
  const card = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(card("Open Accueil, which leads to Panier")).toBeVisible();
  // By a part it shows, as by its own file.
  await expect(card("Open Compte, which leads to Panier")).toBeVisible();
  await expect(card("Open Aide")).toBeVisible();
  await expect(page.locator("path[data-arrow]")).toHaveCount(2);
  const computer = page.viewportSize();
  await expectScreenInBothThemes(page);
  // Chosen on a phone, where nothing hovers.
  await page.getByRole("button", { name: "Start the prototype at Panier" }).click();
  await expect(page.getByText(t("en", "boards.play.map.started"))).toBeVisible();
  await expect(card("Open Panier, which leads to Accueil")).toBeFocused();
  if (computer) await page.setViewportSize(computer);

  // Whoever opens the prototype from now on begins there.
  await page.goto(`/boards/${seeded.boardId}/play`);
  await expect(page.getByRole("figure", { name: "Panier · 2 of 4" })).toBeVisible();
  await page.goto(`/boards/${seeded.boardId}/play?map=1`);
  await card("Open Compte, which leads to Panier").click();
  await expect(page).not.toHaveURL(/map=/);
  await expect(page.getByRole("figure", { name: "Compte · 3 of 4" })).toBeVisible();
});

/** Presses its own link as it opens and every tenth of a second after, and says so with no link at all. */
const PRESSES = (to: string) =>
  `<a id="self" href="${to}">Suite</a><p id="words">Rien ici.</p><script>
let port = null;
addEventListener("message", (event) => { port ??= event.ports[0] ?? null; });
setInterval(() => {
  self.click();
  parent.postMessage({ type: "boardy:act" }, { targetOrigin: "*", includeUserActivation: true });
  port?.postMessage({ v: 1, type: "open", path: "${to}" });
}, 100);
</script>`.replace("self.click", 'document.getElementById("self").click');

test("PRO-02: two screens that press their own links lead nowhere by themselves, and one screen on at each press", async ({
  page,
  account,
  browserName,
}) => {
  test.skip(browserName === "firefox", "a press is told of the whole window alone (decision 0032)");
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const one = await seeded.write("un.html", "Un", 1000, undefined, PRESSES("deux.html"));
  const two = await seeded.write("deux.html", "Deux", 1500, undefined, PRESSES("un.html"));
  const seen: string[] = [];
  await page.goto(`/boards/${seeded.boardId}/play?screen=${one.id}`);
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame())
      seen.push(new URL(frame.url()).searchParams.get("screen") ?? "");
  });
  // Seen and pressed from outside: what Playwright reads in a page, it reads as a person's press there.
  const figure = page.getByRole("figure", { name: /^Un · / });
  await expect(figure).toBeVisible();
  await page.waitForTimeout(2_000);
  expect(seen).toEqual([]);
  // Pressed anywhere in it, it may lead on, as a button does; the next one was not pressed.
  await figure.click();
  await expect(page).toHaveURL(new RegExp(`screen=${two.id}`));
  await page.waitForTimeout(1_500);
  expect([...new Set(seen)]).toEqual([two.id]);
});

test("PRO-02: a page that takes the display as the press goes in still leads where its link does", async ({
  page,
  account,
  browserName,
}) => {
  test.skip(browserName === "firefox", "a press is told of the whole window alone (decision 0032)");
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const { id } = await seeded.write(
    "plein.html",
    "Plein",
    1000,
    "panier.html",
    '<script>addEventListener("pointerdown", () => document.documentElement.requestFullscreen())</script>',
  );
  await page.goto(`/boards/${seeded.boardId}/play?screen=${id}&as=window`);
  await page.frameLocator('iframe[title="Plein"]').locator("#next").click();
  await expect(page).toHaveURL(new RegExp(`screen=${seeded.cart}`));
});

/** Counts what it adds to the cart the prototype's screens share, and shows it. */
const ADDS = `<output id="count">?</output><button type="button" id="add">Ajouter</button>
<script>
const show = () => { count.textContent = (boardy.state.get("cart") ?? []).length; };
addEventListener("boardy:state", show);
add.onclick = () => boardy.state.set("cart", [...(boardy.state.get("cart") ?? []), "Table"]);
</script>`;
/** The same by a module, which a browser runs once the page is read. */
const SHOWS = ADDS.replace("<script>", '<script type="module">');

/** A screen's frame on show: its page may also be held beside it, unseen, before it is asked (PRO-18). */
const frameOf = (title: string) => `iframe[title="${title}"]:not(.invisible)`;

test("PRO-16: what a screen shares is in the next one, the one laid over it and those beside it, and gone once loaded again", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const OVER = '<a id="over" href="tiroir.html" data-cb-over="right">Voir</a>';
  const shop = await seeded.write("boutique.html", "Boutique", 1000, "caisse.html", ADDS + OVER);
  const till = await seeded.write("caisse.html", "Caisse", 1500, "boutique.html", SHOWS);
  await seeded.write("tiroir.html", "Tiroir", 2000, undefined, SHOWS);
  const countIn = (title: string) => page.frameLocator(frameOf(title)).locator("#count");
  const add = (title: string) => page.frameLocator(frameOf(title)).locator("#add").click();
  await page.goto(`/boards/${seeded.boardId}/play?screen=${shop.id}`);
  await expect(countIn("Boutique")).toHaveText("0");
  // As fast as a person never is: none is lost.
  await page
    .frameLocator(frameOf("Boutique"))
    .locator("#add")
    .evaluate((button) => {
      for (let n = 0; n < 5; n++) (button as HTMLButtonElement).click();
    });
  await expect(countIn("Boutique")).toHaveText("5");
  await page.frameLocator(frameOf("Boutique")).locator("#over").click();
  await expect(countIn("Tiroir")).toHaveText("5");
  // Pressed once it has come in: on its way, its button is not where it was read.
  await page
    .getByRole("dialog", { name: "Tiroir" })
    .evaluate((drawer) => Promise.all(drawer.getAnimations().map(({ finished }) => finished)));
  await add("Tiroir");
  await expect(countIn("Tiroir")).toHaveText("6");
  await expect(countIn("Boutique")).toHaveText("6");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Tiroir" })).toBeHidden();
  await page.frameLocator(frameOf("Boutique")).locator("#next").click();
  await expect(page).toHaveURL(new RegExp(`screen=${till.id}`));
  await expect(countIn("Caisse")).toHaveText("6");

  // In the three at once, whichever is pressed.
  await page.getByRole("button", { name: /^Shown in/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(t("en", "boards.play.compare")) })
    .click();
  const beside = (["iphone-16", "ipad-air", "computer"] as const).map(
    (id) => `Caisse · ${t("en", `boards.play.devices.${id}`)}`,
  );
  for (const title of beside) await expect(countIn(title)).toHaveText("6");
  await add(beside[2] ?? "");
  for (const title of beside) await expect(countIn(title)).toHaveText("7");
  await page.reload();
  for (const title of beside) await expect(countIn(title)).toHaveText("0");
});

test("PRO-14, PRO-15: a link pushes the next screen in with nothing blank between, and lays another over its own", async ({
  page,
  account,
}) => {
  test.setTimeout(60_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await seeded.write(
    "accueil.html",
    "Accueil",
    0,
    undefined,
    `<a id="push" href="panier.html" data-cb-transition="push">Panier</a>
     <a id="over" href="filtres.html" data-cb-over="bottom">Filtrer</a>`,
  );
  await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/filtres.html`, {
    html: html("Filtres", "panier.html", '<button id="close" data-cb-close>Fermer</button>'),
    title: "Filtres",
    pageId: seeded.pageId,
    x: 1000,
    y: 0,
    w: 390,
    h: 400,
  });
  await page.goto(`/boards/${seeded.boardId}/play?screen=${seeded.home}&as=iphone-16`);
  const inside = (title: string) => page.frameLocator(frameOf(title));
  await expect(inside("Accueil").locator("#push")).toBeVisible();

  // Each frame drawn: what moves, and how many screens one sees.
  await page.evaluate(() => {
    const seen = { moves: new Set<string>(), fewest: 9 };
    Object.assign(window, { seen });
    const look = () => {
      for (const one of document.getAnimations())
        if (one instanceof CSSAnimation) seen.moves.add(one.animationName);
      const shown = [...document.querySelectorAll("iframe")].filter((frame) =>
        frame.checkVisibility({ visibilityProperty: true }),
      );
      seen.fewest = Math.min(seen.fewest, shown.length);
      requestAnimationFrame(look);
    };
    look();
  });
  const seen = () =>
    page.evaluate(() => {
      const { moves, fewest } = (
        window as unknown as { seen: { moves: Set<string>; fewest: number } }
      ).seen;
      return { moves: [...moves], fewest };
    });
  await inside("Accueil").locator("#push").click();
  await expect(inside("Panier").locator("#next")).toBeVisible();
  await expect(page.locator(frameOf("Accueil"))).toBeHidden();
  await expect.poll(async () => (await seen()).moves).toContain("play-from-right");
  expect((await seen()).fewest).toBe(1);

  // A link of none leads back by itself, pressed once the screen stands still; the one laid over stands on the screen's foot, over it.
  const still = () =>
    page.evaluate(() => Promise.all(document.getAnimations().map((one) => one.finished)));
  await still();
  await inside("Panier").locator("#next").click();
  await expect(page.locator(frameOf("Accueil"))).toBeVisible();
  await expect.poll(async () => (await seen()).moves).toContain("play-to-right");
  await still();
  await inside("Accueil").locator("#over").click();
  const sheet = page.getByRole("dialog", { name: "Filtres" });
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(/over=[0-9a-f-]{36}&side=bottom/);
  // It comes up once its page is drawn, and only then has a movement to wait for.
  await expect(page.locator(frameOf("Filtres"))).toBeVisible();
  await sheet.evaluate((laid) => Promise.all(laid.getAnimations().map((one) => one.finished)));
  const [under, over] = await Promise.all([
    page.locator(frameOf("Accueil")).boundingBox(),
    page.locator(frameOf("Filtres")).boundingBox(),
  ]);
  if (!under || !over) throw new Error("no place on the display");
  expect(over.width).toBeCloseTo(under.width, 0);
  expect(over.y + over.height).toBeCloseTo(under.y + under.height, 0);
  expect(over.height).toBeLessThan(under.height / 2);
  // The keyboard is in it, and back in its screen once Escape took it away.
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("title"));
  expect(await focused()).toBe("Filtres");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  expect(await focused()).toBe("Accueil");
  await expect(page).not.toHaveURL(/over=/);
  // Its own button, then the veil, close it too; a link of its own leads out of it.
  await inside("Accueil").locator("#over").click();
  await inside("Filtres").locator("#close").click();
  await expect(sheet).toHaveCount(0);
  await inside("Accueil").locator("#over").click();
  await expect(sheet).toBeVisible();
  await page.getByRole("button", { name: "Close Filtres" }).click({ position: { x: 20, y: 20 } });
  await expect(sheet).toHaveCount(0);
  await inside("Accueil").locator("#over").click();
  // In the address before the themes load the page again.
  await expect(page).toHaveURL(/over=/);
  await expectScreenInBothThemes(page);
  await inside("Filtres").locator("#next").click();
  await expect(sheet).toHaveCount(0);
  await expect(inside("Panier").locator("#next")).toBeVisible();
});

/** A phone's long page as agents draw it: its bar at the very end, a form, a list with an empty state. */
const APP = `<style>
main{height:1800px} #tabs{position:absolute;inset:auto 0 0;height:64px;display:flex;background:#fff}
#tabs a{flex:1}
</style>
<main>
  <ul id="orders" data-cb-when="base"><li>Table</li></ul>
  <p id="none" data-cb-when="empty">Rien</p>
  <a id="clear" href="#empty">Vider</a>
  <form action="panier.html"><input id="mail" type="email" required><button id="send">Envoyer</button></form>
</main>
<nav id="tabs"><a href="accueil.html"><svg></svg>A</a><a href="panier.html"><svg></svg>B</a></nav>`;

test("PRO-17, PRO-23: a drawn app keeps its bar in sight, checks its form and leads on, and shows its states in place", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const { id } = await seeded.write("appli.html", "Appli", 1000, undefined, APP);
  await page.goto(`/boards/${seeded.boardId}/play?screen=${id}&as=iphone-16`);
  const inside = page.frameLocator(frameOf("Appli"));
  const foot = () =>
    inside.locator("#tabs").evaluate((bar) => Math.round(bar.getBoundingClientRect().bottom));
  await expect.poll(foot).toBe(852);
  await expect(inside.locator("#none")).toBeHidden();
  await inside.locator("#clear").click();
  await expect(inside.locator("#none")).toBeVisible();
  await expect(inside.locator("#orders")).toBeHidden();
  await expect(page).toHaveURL(/when=empty/);
  // The states are in the list of screens too.
  const states = page.getByRole("list", {
    name: t("en", "boards.play.screens.states", { title: "Appli" }),
  });
  await states.getByRole("button", { name: t("en", "boards.play.screens.base") }).click();
  await expect(inside.locator("#orders")).toBeVisible();

  await inside.locator("#send").click();
  await expect(page).toHaveURL(new RegExp(`screen=${id}`));
  await inside.locator("#mail").fill("ada@exemple.fr");
  await inside.locator("#send").click();
  await expect(page).toHaveURL(new RegExp(`screen=${seeded.cart}`));
  // The way back finds the screen as it was left.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`screen=${id}`));
  await expect(inside.locator("#mail")).toHaveValue("ada@exemple.fr");
});

test("PRO-19, PRO-20: a screen drawn twice goes from the phone's to the computer's, and any is found by its name", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const put2 = (path: string, title: string, x: number, w: number, link: string) =>
    put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/${path}`, {
      html: html(title, link),
      title,
      pageId: seeded.pageId,
      x,
      y: 2000,
      w,
      h: 800,
    });
  await put2("boutique.html", "Boutique", 0, 1280, "fiche.html");
  await put2("boutique-mobile.html", "Boutique mobile", 1400, 390, "fiche.html");
  await put2("fiche.html", "Fiche", 1900, 1280, "boutique.html");
  await put2("fiche-mobile.html", "Fiche mobile", 3300, 390, "boutique.html");
  const format = page.getByRole("group", { name: t("en", "boards.play.drawnFor.label") });
  // Drawn for a computer alone, it is whole in the phone, smaller, and said so.
  const { id } = await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/large.html`, {
    html: '<!doctype html><title>Large</title><body style="margin:0"><main style="width:1280px;height:800px">Large</main>',
    title: "Large",
    pageId: seeded.pageId,
    x: 3800,
    y: 2000,
    w: 1280,
    h: 800,
  });
  await page.goto(`/boards/${seeded.boardId}/play?screen=${id}&as=screen`);
  await format.getByRole("button", { name: t("en", "boards.play.drawnFor.phone") }).click();
  const large = page.frameLocator('iframe[title="Large"]').locator("main");
  await expect
    .poll(() => large.evaluate((main) => main.getBoundingClientRect().right <= innerWidth + 1))
    .toBe(true);
  await expect(page.getByText(t("en", "boards.play.drawnFor.only.computer"))).toBeVisible();

  await page.goto(`/boards/${seeded.boardId}/play`);
  const list = page.getByRole("complementary", { name: t("en", "boards.play.screens.title") });
  await list.getByRole("searchbox").fill("boutique");
  await list.getByRole("button", { name: "Boutique", exact: true }).click();
  await expect(page.locator('iframe[title="Boutique"]')).toBeVisible();
  await format.getByRole("button", { name: t("en", "boards.play.drawnFor.phone") }).click();
  await expect(page.locator('iframe[title="Boutique mobile"]')).toBeVisible();
  // The link names the computer's: the phone's opens, as it is played on one.
  await page.frameLocator('iframe[title="Boutique mobile"]').locator("#next").click();
  await expect(page.locator('iframe[title="Fiche mobile"]')).toBeVisible();
  await expectScreenInBothThemes(page);
});

test("PRO-26: Play opens every prototype of the page, the one it would play chosen, and its keys play at once", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const section = crypto.randomUUID();
  await apiWrite(page, organizationId, `/api/v1/pages/${seeded.pageId}/changes`, {
    changes: [
      { op: "create", id: section, kind: "zone", name: "Achat", x: 450, y: -50, w: 500, h: 1000 },
      { op: "reparentScreen", id: seeded.cart, parentId: section, x: 500, y: 0 },
    ],
  });
  await canvas.open(seeded.boardId);
  const play = page.getByRole("button", { name: t("en", "boards.play.open"), exact: true });
  await play.click();
  const card = (name: RegExp) => page.getByRole("button", { name });
  await expect(card(new RegExp(t("en", "boards.play.choices.start")))).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Closed by its key, the focus is back on Play, which opens it again.
  await page.keyboard.press("Escape");
  await expect(card(/^Achat/)).toHaveCount(0);
  await expect(play).toBeFocused();
  await play.click();
  await card(/^Achat/).click();
  await page.getByRole("button", { name: t("en", "boards.play.run"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/play\\?page=${seeded.pageId}&screen=${seeded.cart}`));
  await canvas.open(seeded.boardId);
  await page.keyboard.press("Shift+Space");
  await expect(
    page.getByRole("region", { name: t("en", "boards.play.beside.title") }),
  ).toBeVisible();
});

test("PRO-27: beside the board, the prototype leads the board's view, a screen pressed there shows in it, and its width is kept", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  await page.getByRole("button", { name: t("en", "boards.play.open"), exact: true }).click();
  await page.getByRole("button", { name: t("en", "boards.play.beside.open") }).click();
  await expect(page).toHaveURL(/beside=1/);
  const beside = page.getByRole("region", { name: t("en", "boards.play.beside.title") });
  const shown = (title: string) => beside.locator(`iframe[title="${title}"]:not(.invisible)`);
  const played = (id: string) => page.locator(`[data-playing="${id}"]`);
  await expect(shown("Accueil")).toBeVisible();
  await expect(played(seeded.home)).toBeInViewport();
  // A link pressed in it takes the board there, by its own camera.
  await beside.frameLocator('iframe[title="Accueil"]').locator("#next").click();
  await expect(shown("Panier")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`screen=${seeded.cart}`));
  const cart = played(seeded.cart);
  const left = async () => {
    const [board, screen] = [await beside.boundingBox(), await cart.boundingBox()];
    if (!board || !screen) return Number.NaN;
    return Math.abs(screen.x + screen.width / 2 - board.x / 2);
  };
  await expect.poll(left).toBeLessThan(20);
  // Another screen pressed on the board is shown, and the view stays under the hand.
  const box = await cart.boundingBox();
  if (!box) throw new Error("no screen box");
  const apart = (500 / 390) * box.width;
  await page.mouse.click(Math.max(16, box.x - apart + box.width - 12), box.y + box.height / 2);
  await expect(shown("Accueil")).toBeVisible();
  await expect(played(seeded.home)).toBeVisible();
  // Its width, by the keyboard, is kept from one visit to the next.
  const edge = page.getByRole("separator", { name: t("en", "boards.play.beside.resize") });
  const before = (await beside.boundingBox())?.width ?? 0;
  await edge.press("ArrowRight");
  await edge.press("ArrowRight");
  await expect.poll(async () => (await beside.boundingBox())?.width).toBeCloseTo(before - 48, 0);
  await page.reload();
  await expect(shown("Accueil")).toBeVisible();
  await expect.poll(async () => (await beside.boundingBox())?.width).toBeCloseTo(before - 48, 0);
  await expectAccessible(page);
  await beside.getByRole("button", { name: t("en", "boards.play.beside.close") }).click();
  await expect(beside).toHaveCount(0);
  await expect(page).not.toHaveURL(/beside/);
  // A window with no room for both plays it alone.
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(`/boards/${seeded.boardId}?beside=1&screen=${seeded.cart}`);
  await expect(page).toHaveURL(new RegExp(`/play\\?.*screen=${seeded.cart}`));
});

test("PRO-28, PRO-29, CMT-16, HIS-09: a remark is left on the screen played, resolved in the version that changed it, and a version of before plays as it was", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const { boardId, pageId, home, agent } = await seedScreens(page, organizationId);
  const name = (called: string) =>
    apiWrite(page, organizationId, `/api/v1/boards/${boardId}/versions`, { name: called });
  await name("Version 1");
  await page.goto(`/boards/${boardId}/play?page=${pageId}&screen=${home}`);
  const shown = page.frameLocator('iframe[title="Accueil"]:not(.invisible)').first();
  await expect(shown.getByRole("heading", { name: "Accueil" })).toBeVisible();

  // Its tool, a press on the page, then the words: the page itself is not followed meanwhile.
  await page.getByRole("button", { name: t("en", "boards.play.comment"), exact: true }).click();
  const over = page.getByRole("button", { name: "Comment on Accueil" });
  const link = await shown.locator("#next").boundingBox();
  if (!link) throw new Error("no link to remark on");
  await expect(over).toBeVisible();
  await page.mouse.click(link.x + link.width / 2, link.y + link.height / 2);
  await page
    .getByRole("textbox", { name: t("en", "comments.board.field") })
    .fill("Plus chaleureux");
  await expectAccessible(page);
  await page.keyboard.press("ControlOrMeta+Enter");
  const said = page.getByRole("button", { name: /^Plus chaleureux/ });
  await expect(said).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`screen=${home}`));
  // The element under the press is named by the API, a moment after.
  await expect
    .poll(async () => {
      const read = await page.request.get(`/api/v1/boards/${boardId}/threads`, {
        headers: { "x-organization-id": organizationId },
      });
      const [thread] = (await read.json()).data;
      return [thread.screen.id, thread.element?.words];
    })
    .toEqual([home, "Continuer"]);

  // An agent answers it with another file, kept under a name, then the remark is resolved.
  await rewrite(agent, boardId, "accueil.html", html("Bienvenue", "panier.html"));
  await name("Version 2");
  await expect(shown.getByRole("heading", { name: "Bienvenue" })).toBeVisible({ timeout: 15_000 });
  await said.click();
  await page.getByRole("button", { name: t("en", "comments.board.resolve"), exact: true }).click();
  await expect(page.getByText("Done in Version 2")).toBeVisible();

  // The film: the version of before is played as it was, its remarks to be read alone.
  await page.getByRole("button", { name: t("en", "boards.play.versions.label") }).click();
  const film = page.getByRole("list", { name: t("en", "boards.play.versions.label") });
  await film.getByRole("button", { name: /^Version 1/ }).click();
  await expect(page).toHaveURL(/version=/);
  await expect(shown.getByRole("heading", { name: "Accueil" })).toBeVisible();
  await expect(over).toHaveCount(0);
  await expect(page.getByText("Plus chaleureux")).toHaveCount(0);
  await shown.locator("#next").click();
  await expect(page.locator('iframe[title="Panier"]:not(.invisible)')).toBeVisible();
  await expect(page).toHaveURL(/version=/);
  await page.goBack();
  await film.getByRole("button", { name: /^Now/ }).click();
  await expect(shown.getByRole("heading", { name: "Bienvenue" })).toBeVisible();
  await expect(page).not.toHaveURL(/version=/);
});
