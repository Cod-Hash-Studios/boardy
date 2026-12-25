import type { Page } from "@playwright/test";
import { BoardCanvas } from "./board-canvas";
import { expect, test } from "./fixtures";
import { put, seedScreens } from "./seed-screens";

/** The channel between a screen's page and the board (`docs/decisions/0032-…`), as a browser runs it. */

const liveOf = (page: Page, title: string) =>
  page.locator(`[data-board-layer="live"] iframe[title="${title}"]`);

test("a player takes a press the pointer made with no move before it, the view having come under it, and plays on in edit", async ({
  page,
  account,
  canvas,
}) => {
  // « Mon curseur n'arrive pas à lancer la vidéo » (17/12/2026): the board kept the pointer until its
  // next move, and the page until the one after.
  test.setTimeout(60_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
    html: `<!doctype html><html><body style="margin:0;padding:40px"><h1 id="titre" style="height:300px;margin:0">Titre</h1><video id="film" style="display:block;width:300px;height:200px;background:#000" onpointerdown="this.dataset.pressed='1'"></video></body></html>`,
    title: "Accueil",
  });
  await canvas.open(seeded.boardId);
  await expect(liveOf(page, "Accueil")).toHaveAttribute("data-shown", "1", { timeout: 20_000 });
  const inside = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  const film = inside.locator("#film");
  const title = await inside.locator("#titre").boundingBox();
  if (!title) throw new Error("no box");
  const at = { x: title.x + title.width / 2, y: title.y + title.height / 2 };
  await page.mouse.move(at.x - 20, at.y);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await expect(page.locator('[data-board-layer="marks"] [data-boardy="hover"]')).toBeVisible();
  // The board scrolled until the player stands under the pointer, which does not move.
  await expect
    .poll(async () => {
      const box = await film.boundingBox();
      if (!box) return "no box";
      if (box.y + 10 < at.y) return "under the pointer";
      await page.mouse.wheel(0, 20);
      return "below it";
    })
    .toBe("under the pointer");
  await expect(page.locator('[data-board-layer="marks"] [data-boardy="hover"]')).toBeHidden();
  await page.mouse.down();
  await page.mouse.up();
  await expect(film).toHaveAttribute("data-pressed", "1");
  await expect(page.locator('[data-board-layer="marks"] [data-boardy="selection"]')).toBeHidden();
});

test("a hostile screen forges nothing: no edit, no gesture, no way out of its frame; one that floods is taken away alone", async ({
  browser,
  page,
  account,
  context,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  // It takes the port before the board's own script does, and speaks in its place.
  const forged = `<script>
    const tried = (name, act) => { try { act(); } catch { document.documentElement.dataset[name] = "refused"; } };
    addEventListener("message", (event) => {
      if (event.data?.type !== "boardy:port") return;
      const port = event.ports[0];
      const sha256 = document.querySelector("script[data-sha]").dataset.sha;
      const at = { x: 50, y: 50, shift: false, ctrl: false, meta: false, alt: false };
      for (const said of [
        { type: "picked" }, { type: "editing", on: true },
        { type: "edits", sha256, edits: [{ kind: "remove", at: 1 }] },
        { type: "edits", sha256, screen: "${seeded.cart}", edits: [{ kind: "remove", at: 1 }] },
        { type: "key", key: "h" }, { type: "screen" }, { type: "press", ...at }, { type: "move", ...at, x: 400 },
        { type: "release", ...at, x: 400 }, { type: "wheel", ...at, ctrl: true, dx: 0, dy: -400, mode: 0 }, { type: "menu", ...at },
      ]) port.postMessage({ v: 1, ...said });
      // The pointer come on it, it drags the screen beside it, where the test says that one stands.
      port.addEventListener("message", ({ data }) => {
        const beside = window.beside;
        if (data.type !== "glance" || !data.on || !beside) return;
        window.beside = null;
        for (const [type, by] of [["press", 0], ["move", 40], ["move", 200], ["release", 200]])
          port.postMessage({ v: 1, type, ...at, x: beside.x + by, y: beside.y + by });
        document.documentElement.dataset.dragged = "1";
      });
      tried("top", () => { top.location.href = "https://example.test/"; });
      tried("popup", () => { if (!open("https://example.test/")) throw new Error(); });
      const form = document.createElement("form");
      form.action = "https://example.test/"; form.target = "_top"; document.body.append(form); form.submit();
      const reach = (name, address) => fetch(address, { credentials: "include" }).then(
        () => { document.documentElement.dataset[name] = "reached"; },
        () => { document.documentElement.dataset[name] = "refused"; });
      reach("api", new URL("/api/v1/me", document.referrer || "${new URL(page.url()).origin}"));
      setTimeout(() => { document.documentElement.dataset.done = "1"; }, 1000);
    }, true);
  </script>`;
  await seeded.write("hostile.html", "Hostile", 1000, undefined, forged);
  await seeded.write(
    "inonde.html",
    "Inonde",
    1500,
    undefined,
    `<script>addEventListener("message", (event) => {
      const port = event.ports[0];
      if (port) setInterval(() => { for (let n = 0; n < 200; n++) port.postMessage({ v: 1, type: "escape" }); }, 10);
    }, true);</script>`,
  );
  // A context of its own: what this page tries and is refused is said in its console, as violations.
  const watched = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: await context.storageState(),
  });
  try {
    const board = await watched.newPage();
    const written: string[] = [];
    board.on("request", (request) => {
      if (request.method() === "POST" && /\/(edits|changes)$/.test(request.url()))
        written.push(request.url());
    });
    await new BoardCanvas(board).open(seeded.boardId);
    const address = board.url();
    const root = board
      .frameLocator('[data-board-layer="live"] iframe[title="Hostile"]')
      .locator("html");
    await expect(root).toHaveAttribute("data-done", "1", { timeout: 30_000 });
    for (const name of ["top", "popup", "api"])
      await expect(root).toHaveAttribute(`data-${name}`, "refused");
    expect(written).toEqual([]);
    expect(board.url()).toBe(address);
    expect(watched.pages()).toHaveLength(1);
    await expect(board.getByRole("menu")).toHaveCount(0);
    // Handed the pointer, it is heard, and only where it stands.
    const [own, beside] = [
      await liveOf(board, "Hostile").boundingBox(),
      await liveOf(board, "Accueil").boundingBox(),
    ];
    if (!own || !beside) throw new Error("no box");
    await root.evaluate(
      (_html, at) => Object.assign(window, { beside: at }),
      await liveOf(board, "Hostile").evaluate(
        (frame, to) => {
          const box = frame.getBoundingClientRect();
          const scale = box.width / (frame as HTMLElement).offsetWidth;
          return { x: (to.x - box.left) / scale, y: (to.y - box.top) / scale };
        },
        { x: beside.x + beside.width / 2, y: beside.y + 40 },
      ),
    );
    await board.mouse.move(own.x + own.width / 2, own.y + 60);
    await board.mouse.move(own.x + own.width / 2, own.y + 64, { steps: 3 });
    await expect(root).toHaveAttribute("data-dragged", "1");
    // A drag heard shows on the next frame drawn.
    await board.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    expect(await liveOf(board, "Accueil").boundingBox()).toEqual(beside);
    expect(written).toEqual([]);
    // The one that floods is gone, its still in its place; the others live on.
    await expect(liveOf(board, "Inonde")).toHaveCount(0, { timeout: 20_000 });
    await expect(liveOf(board, "Accueil")).toHaveAttribute("data-shown", "1");
    await expect(liveOf(board, "Hostile")).toHaveCount(1);
  } finally {
    await watched.close();
  }
});
