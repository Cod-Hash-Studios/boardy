import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { BoardCanvas, CANVAS_WORKER } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { apiWrite, t } from "./helpers";
import { call, html, put, seedScreens } from "./seed-screens";

async function screenOf(id: string): Promise<{ x: number; y: number; w: number }> {
  const [row] = await sql()<{ x: number; y: number; w: number }[]>`
    select x, y, w from screen where id = ${id}
  `;
  if (!row) throw new Error(`no screen ${id}`);
  return row;
}

test("BRD-04, BRD-07, PRO-01 to PRO-06, exports: a screen written through the API is seen, moved, played and exported", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const probes: unknown[] = [];
  await page.exposeFunction("__probe", (data: unknown) => void probes.push(data));
  await page.addInitScript(() => {
    addEventListener("message", (event) => {
      if (event.data?.type === "probe")
        (window as unknown as { __probe: (d: unknown) => void }).__probe(event.data);
    });
  });

  await canvas.open(seeded.boardId);
  // Each screen live, from the screens' own origin, sandboxed to its scripts, its name above it.
  const home = page.locator('[data-board-layer="live"] iframe[title="Accueil"]');
  await expect(home).toHaveAttribute("sandbox", "allow-scripts", { timeout: 20_000 });
  expect(new URL((await home.getAttribute("src")) ?? "").origin).not.toBe(
    new URL(page.url()).origin,
  );
  await expect(canvas.screenNamed("Panier")).toBeVisible();
  // BRD-50: for who may change the board, the element of its page under the pointer is outlined,
  // and a press selects that one, the deepest; Escape climbs to its parent, then to the screen.
  // A second press on words types in them. No mode to enter: no control to leave one shows.
  const seen = await home.boundingBox();
  if (!seen) throw new Error("The live screen has no place on the display");
  const letGo = page.getByRole("button", { name: t("en", "boards.board.useScreen.stop") });
  const inside = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  const hover = page.locator('[data-board-layer="marks"] [data-boardy="hover"]');
  const selection = page.locator('[data-board-layer="marks"] [data-boardy="selection"]');
  // Until its page is shown, a press is the board's.
  await expect(home).toHaveAttribute("data-shown", "1");
  const title = await inside.locator("h1").boundingBox();
  if (!title) throw new Error("The screen's title has no place on the display");
  const at = { x: title.x + title.width / 4, y: title.y + title.height / 2 };
  await page.mouse.move(at.x, at.y);
  await expect(hover).toBeVisible();
  await page.mouse.click(at.x, at.y);
  await expect(selection).toBeVisible({ timeout: 5_000 });
  // The title itself, not the page around it.
  await expect
    .poll(async () => Math.round((await selection.boundingBox())?.height ?? 0))
    .toBe(Math.round(title.height));
  await expect(letGo).toBeHidden();
  // Escape climbs: its parent, larger; past the outermost, the screen itself is selected.
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await selection.boundingBox())?.height ?? 0)
    .toBeGreaterThan(title.height);
  await page.keyboard.press("Escape");
  await expect(selection).toBeHidden();
  // The screen selected, the board takes the keyboard back from its page, a frame later.
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
  // A double press on words: the caret there, typed in, kept by Escape and written at once.
  const written = page.waitForResponse(
    (answer) => answer.url().includes("/edits") && answer.request().method() === "POST",
  );
  await page.mouse.move(at.x + 1, at.y);
  await expect(hover).toBeVisible();
  await page.mouse.dblclick(at.x, at.y);
  await expect(inside.locator("h1[contenteditable]")).toHaveCount(1);
  await page.keyboard.type("!");
  await page.keyboard.press("Escape");
  expect((await written).status()).toBe(200);
  await expect(inside.locator("h1")).toContainText("!");
  await expect(inside.locator("h1[contenteditable]")).toHaveCount(0);
  // Screens are untrusted code: no cookie of ours, no answer of the API in our name.
  await expect.poll(() => probes.length, { timeout: 15_000 }).toBeGreaterThan(0);
  for (const probe of probes)
    expect(probe).toMatchObject({ cookie: expect.stringMatching(/^(|blocked)$/) });

  // BRD-07: a screen written while the board is open appears within 2 seconds.
  await seeded.write("compte.html", "Compte", 1000);
  // Its name, then the mark of the agent that just wrote it.
  await expect(canvas.screenNamed("Compte")).toBeVisible({ timeout: 2_000 + 1_000 });

  // BRD-04: a screen moved by hand, saved through the page's batch.
  const before = await screenOf(seeded.home);
  const box = await home.boundingBox();
  if (!box) throw new Error("no screen box");
  await page.getByRole("button", { name: t("en", "boards.board.tools.select") }).click();
  // Its page is handed the pointer by a message: what it outlines, not selected yet, says it has it.
  await inside.locator("#next").hover();
  await expect(hover).toBeVisible();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 120, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByText(/^Saved at /)).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => (await screenOf(seeded.home)).y).toBeGreaterThan(before.y + 40);

  // PRO-01: the screen selected plays first, on a dark ground: a click on its name selects it.
  const moved = await home.boundingBox();
  if (!moved) throw new Error("no screen box");
  // BRD-05: a double press on its name renames it, as a frame's does.
  await page.mouse.dblclick(moved.x + 12, moved.y - 8);
  const naming = page.getByRole("dialog", { name: t("en", "boards.board.renameScreen.title") });
  await expect(naming).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(naming).toBeHidden();
  await page.mouse.click(moved.x + 12, moved.y - 8);
  // The bar's, before the one beside the screen selected.
  const plays = page.getByRole("button", { name: t("en", "boards.play.open"), exact: true });
  await plays.first().click();
  await page.getByRole("button", { name: t("en", "boards.play.run"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`screen=${seeded.home}`));
  const player = page.locator('iframe[title="Accueil"]');
  // PRO-25: a phone's screen in its phone, run for real there.
  await expect(player).toHaveAttribute("sandbox", "allow-scripts allow-pointer-lock");
  // Moved below the others, Accueil is now the board's third in reading order.
  await expect(page.getByRole("figure", { name: "Accueil · 3 of 3" })).toBeVisible();
  // PRO-02: the screen's own link opens the screen it names.
  await page.frameLocator('iframe[title="Accueil"]').locator("#next").click();
  await expect(page).toHaveURL(new RegExp(`screen=${seeded.cart}`));
  await expect(page.getByRole("figure", { name: "Panier · 1 of 3" })).toBeVisible();
  // PRO-03: the arrows follow the board's order, whatever the links.
  await page.getByRole("button", { name: t("en", "boards.play.next") }).click();
  await expect(page.getByRole("figure", { name: "Compte · 2 of 3" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("figure", { name: "Panier · 1 of 3" })).toBeVisible();
  // PRO-05: who may edit comments.
  await expect(page.getByRole("button", { name: t("en", "boards.play.comment") })).toBeVisible();
  // PRO-06: Leave opens the board again.
  await page.getByRole("link", { name: t("en", "boards.play.back") }).click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seeded.boardId}\\?page=`));
  await expect(page.locator('[data-board-layer="live"] iframe').first()).toBeVisible({
    timeout: 20_000,
  });

  // Exports: the page as PDF, a job whose readiness is said, then its file fetched.
  await page.getByRole("button", { name: t("en", "boards.board.more"), exact: true }).click();
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("menuitem", { name: t("en", "boards.exports.page") }).click();
  await expect(page.getByText(/is being prepared|is ready/)).toBeVisible();
  await expect(page.getByText("The PDF is ready.")).toBeVisible({ timeout: 60_000 });
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
});

/** What this browser kept of a page's screens as their sharp copies: each its widest, and its width. */
function keptNear(page: Page, pageId: string) {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase | null>((done) => {
      const opened = indexedDB.open("boardy-pictures", 1);
      // Never made here: opened before the board made it, the store would be left with no table,
      // and the board would keep nothing in it for the whole visit (seen as a flake: none kept).
      opened.onupgradeneeded = () => opened.transaction?.abort();
      opened.onsuccess = () => done(opened.result);
      opened.onerror = () => done(null);
    });
    if (!db) return [];
    if (!db.objectStoreNames.contains("near")) {
      db.close();
      return [];
    }
    const rows = await new Promise<{ screen: string; width: number }[]>((done) => {
      const read = db.transaction("near").objectStore("near").index("page").getAll(id);
      read.onsuccess = () => done(read.result);
      read.onerror = () => done([]);
    });
    db.close();
    return rows.map((row) => ({ screen: row.screen, width: row.width }));
  }, pageId);
}

test("a board's pictures are read ahead and kept, each its widest, so no zoom asks for them again", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  // Their images, drawn by the worker: the page then names each one's address.
  const drawn = async () => {
    const answer = await page.request.fetch(`/api/v1/boards/${seeded.boardId}`, {
      headers: { "x-organization-id": organizationId },
    });
    const board = (await answer.json()).data as { page: { screens: { imageAt: string | null }[] } };
    return board.page.screens.filter((screen) => screen.imageAt !== null).length;
  };
  await expect.poll(drawn, { timeout: 60_000 }).toBe(2);
  const asked: { path: string; priority: string }[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/images\/[0-9a-f-]{36}\/large/.test(path))
      asked.push({ path, priority: request.headers()["priority"] ?? "" });
  });
  // Read before the board has made its store, as a first look under load does: nothing is kept
  // yet, and the look leaves no store behind for the board to find without its tables.
  await page.goto("/");
  expect(await keptNear(page, seeded.pageId)).toEqual([]);
  await canvas.open(seeded.boardId);
  // With nothing done on the board, every screen of the page is kept at its widest, its large
  // image read once each.
  await expect
    .poll(
      async () => (await keptNear(page, seeded.pageId)).filter((row) => row.width >= 1280).length,
      {
        timeout: 60_000,
      },
    )
    .toBe(2);
  const kept = await keptNear(page, seeded.pageId);
  expect(kept.map((row) => row.screen).sort()).toEqual([seeded.home, seeded.cart].sort());
  // As wide as the large image is drawn: a phone's 390, at 1280.
  for (const row of kept) expect(row.width).toBe(1280);
  expect(new Set(asked.map((one) => one.path)).size).toBe(2);
  expect(asked).toHaveLength(2);
});

test("a computer's screen is kept at twice its width, what a 2x display shows of it at 100 %", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const wide = await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/site.html`, {
    html: html("Site"),
    title: "Site",
    pageId: seeded.pageId,
    x: 1000,
    y: 0,
    w: 1440,
    h: 900,
  });
  const isDrawn = async () => {
    const [row] = await sql()<{ drawn: boolean }[]>`
      select image_sharp_key is not null as drawn from screen where id = ${wide.id}
    `;
    return row?.drawn;
  };
  await expect.poll(isDrawn, { timeout: 60_000 }).toBe(true);
  expect(await isDrawn()).toBe(true);
  await canvas.open(seeded.boardId);
  const widthOf = async () =>
    (await keptNear(page, seeded.pageId)).find((row) => row.screen === wide.id)?.width;
  await expect.poll(widthOf, { timeout: 60_000 }).toBe(2880);
});

test("a picture whose read ahead failed is asked again later in the visit, and kept", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const drawn = async () => {
    const answer = await page.request.fetch(`/api/v1/boards/${seeded.boardId}`, {
      headers: { "x-organization-id": organizationId },
    });
    const board = (await answer.json()).data as { page: { screens: { imageAt: string | null }[] } };
    return board.page.screens.filter((screen) => screen.imageAt !== null).length;
  };
  await expect.poll(drawn, { timeout: 60_000 }).toBe(2);
  // Each large image's first read is lost, as on a poor link: left for a next visit, the page's
  // pictures stayed unread for the whole of this one.
  const lost = new Set<string>();
  await page.route(/\/images\/[0-9a-f-]{36}\/large/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (lost.has(path)) return route.continue();
    lost.add(path);
    return route.abort("connectionfailed");
  });
  await canvas.open(seeded.boardId);
  await expect
    .poll(
      async () => (await keptNear(page, seeded.pageId)).filter((row) => row.width >= 1280).length,
      {
        timeout: 60_000,
      },
    )
    .toBe(2);
  expect(lost.size).toBe(2);
});

test("BRD-06: an image placed on the board through its upload, and each refusal said", async ({
  page,
  context,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const picker = page.locator('input[type="file"]');
  const images = () =>
    sql()<{ w: number; h: number }[]>`
      select w::float as w, h::float as h from board_node
      where page_id = ${seeded.pageId} and object->>'kind' = 'image' and archived_at is null
      order by w
    `;

  // A 1 px PNG: sent, then an object of the page.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
    "base64",
  );
  await picker.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await expect.poll(async () => (await images()).length, { timeout: 15_000 }).toBe(1);

  // A drawing copied as SVG, as Figma gives it: placed at its size, as a picture of it.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      `<svg width="48" height="24" viewBox="0 0 48 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect width="48" height="24" rx="6" fill="#0D99FF"/></svg>`,
    ),
  );
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  await page.mouse.move(area.x + 300, area.y + 300);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await images()).length, { timeout: 15_000 }).toBe(2);
  expect((await images())[1]).toEqual({ w: 48, h: 24 });

  // Past 10 MB: said before anything is sent.
  await picker.setInputFiles({
    name: "grande.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
  });
  await expect(page.locator("[data-image-failure]")).toHaveText(
    t("en", "screens.errors.FILE_TOO_LARGE"),
  );

  // A type the board refuses.
  await picker.setInputFiles({
    name: "photo.heic",
    mimeType: "image/heic",
    buffer: Buffer.from("ftypheic"),
  });
  await expect(page.locator("[data-image-failure]")).toHaveText(
    t("en", "screens.errors.FILE_TYPE_REFUSED"),
  );

  // A file that is no image, dropped: said as well, never refused in silence.
  await expect(page.locator("[data-image-failure]")).toBeEmpty({ timeout: 10_000 });
  const board = page.getByRole("application");
  const pdf = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["%PDF-1.4"], "brief.pdf", { type: "application/pdf" }));
    return data;
  });
  await board.dispatchEvent("dragover", { dataTransfer: pdf });
  await board.dispatchEvent("drop", { dataTransfer: pdf });
  await expect(page.locator("[data-image-failure]")).toHaveText(
    t("en", "screens.errors.FILE_TYPE_REFUSED"),
  );

  // An export refused: its sentence goes under the bar's buttons, Share kept beside the others.
  await page.route(/\/api\/v1\/boards\/[^/]+\/exports$/, (route) =>
    route.fulfill({
      status: 413,
      contentType: "application/problem+json",
      body: JSON.stringify({ status: 413, code: "EXPORT_TOO_LARGE", detail: "Too many screens" }),
    }),
  );
  await page.getByRole("button", { name: t("en", "boards.board.more"), exact: true }).click();
  await page.getByRole("menuitem", { name: t("en", "boards.exports.page") }).click();
  const refusal = page.getByText(t("en", "screens.errors.EXPORT_TOO_LARGE"));
  await expect(refusal).toBeVisible();
  const share = await page
    .getByRole("button", { name: t("en", "boards.board.share") })
    .boundingBox();
  const play = await page
    .getByRole("button", { name: t("en", "boards.play.open"), exact: true })
    .boundingBox();
  const said = await refusal.boundingBox();
  expect(share?.y).toBe(play?.y);
  expect(said?.y ?? 0).toBeGreaterThan((share?.y ?? 0) + (share?.height ?? 0) - 1);
});

test("BRD-06: a video placed on the board arrives in another tab, then plays in place, its sound off", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  // A second tab on the board, as another person would be: it sees the video arrive.
  const other = await page.context().newPage();
  await new BoardCanvas(other).open(seeded.boardId);
  await canvas.open(seeded.boardId);

  await page.locator('input[type="file"]').setInputFiles({
    name: "demo.webm",
    mimeType: "video/webm",
    buffer: readFileSync(new URL("./media/clip.webm", import.meta.url)),
  });
  // An image object of the page, its first frame, playing a video of the board's files.
  await expect
    .poll(
      async () =>
        (
          await sql()<{ n: number }[]>`
            select count(*)::int as n from board_node
            where page_id = ${seeded.pageId} and object->'video'->>'fileKey' is not null
              and archived_at is null
          `
        )[0]?.n,
      { timeout: 20_000 },
    )
    .toBe(1);
  const playLabel = t("en", "boards.board.video.play");
  await expect(other.getByRole("button", { name: playLabel }).first()).toBeVisible({
    timeout: 15_000,
  });

  // Nothing of it is loaded before it is played: its button alone.
  await expect(page.locator("video")).toHaveCount(0);
  await page.getByRole("button", { name: playLabel }).first().click();
  const video = page.locator("video[data-video-of]");
  await expect(video).toHaveCount(1);
  await expect
    .poll(() => video.evaluate((one: HTMLVideoElement) => one.currentTime), { timeout: 15_000 })
    .toBeGreaterThan(0.2);
  expect(await video.evaluate((one: HTMLVideoElement) => one.muted)).toBe(true);

  // Its bar, shown with the pointer over it: paused, then its sound turned on.
  const box = await page.locator("[data-video]").first().boundingBox();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + 20);
  await page.getByRole("button", { name: t("en", "boards.board.video.pause") }).click();
  await expect.poll(() => video.evaluate((one: HTMLVideoElement) => one.paused)).toBe(true);
  await page.getByRole("button", { name: t("en", "boards.board.video.soundOn") }).click();
  expect(await video.evaluate((one: HTMLVideoElement) => one.muted)).toBe(false);
});

test("BRD-06: an image deleted is said as it goes, and its “Undo” puts it back", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);

  // An image large enough to be pressed: placed at the canvas's centre, where the press finds it.
  const png = Buffer.from(
    await page.evaluate(async () => {
      const drawn = new OffscreenCanvas(240, 240);
      const pen = drawn.getContext("2d");
      if (pen) {
        pen.fillStyle = "#12d6a0";
        pen.fillRect(0, 0, 240, 240);
      }
      const blob = await drawn.convertToBlob({ type: "image/png" });
      return [...new Uint8Array(await blob.arrayBuffer())];
    }),
  );
  await page.locator('input[type="file"]').setInputFiles({
    name: "carre.png",
    mimeType: "image/png",
    buffer: png,
  });
  const images = async () =>
    (
      await sql()<{ n: number }[]>`
        select count(*)::int as n from board_node
        where page_id = ${seeded.pageId} and object->>'kind' = 'image' and archived_at is null
      `
    )[0]?.n;
  await expect.poll(images, { timeout: 15_000 }).toBe(1);

  const box = await canvas.surface.boundingBox();
  if (!box) throw new Error("the canvas has no box");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press("Delete");
  // The toast's own “Undo”, not the bar's, which undoes the last gesture. A toast leaves by
  // itself but stays under the pointer: rested on it, it waits for what follows, however slow.
  const back = page
    .locator("[data-slot=toast]")
    .filter({ hasText: "Image deleted" })
    .getByRole("button", { name: t("en", "boards.board.undoRemoval") });
  await back.hover();
  await expect.poll(images, { timeout: 15_000 }).toBe(0);
  // BRD-28: a gesture after the removal, every screen moved by the arrows, and the toast's “Undo”
  // still puts the image back, the screens left where they are.
  const places = async () =>
    (
      await sql()<{ x: number }[]>`
        select x from screen where page_id = ${seeded.pageId} and archived_at is null order by x
      `
    ).map(({ x }) => Number(x));
  expect(await places()).toEqual([0, 500]);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(places, { timeout: 15_000 }).toEqual([10, 510]);
  await back.click();
  await expect.poll(images, { timeout: 15_000 }).toBe(1);
  // Back for good: its object names a file the board still holds, it is drawn, and a reload keeps it.
  const kept = async () =>
    (
      await sql()<{ n: number }[]>`
        select count(*)::int as n from board_node n
        join board_file f on f.file_key = n.object->>'fileKey'
        where n.page_id = ${seeded.pageId} and n.object->>'kind' = 'image' and n.archived_at is null
      `
    )[0]?.n;
  await expect.poll(kept, { timeout: 15_000 }).toBe(1);
  expect(await places()).toEqual([10, 510]);
  // The square's green (#12d6a0), which no seeded screen shows, found in a capture of the page: the
  // board's canvas holds images of another origin, so it cannot be read itself.
  const drawnSquare = async () =>
    page.evaluate(
      async (shot) => {
        const bytes = Uint8Array.from(atob(shot), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const drawn = new OffscreenCanvas(bitmap.width, bitmap.height);
        const pen = drawn.getContext("2d");
        if (!pen) return false;
        pen.drawImage(bitmap, 0, 0);
        const { data } = pen.getImageData(0, 0, drawn.width, drawn.height);
        let seen = 0;
        for (let i = 0; i < data.length; i += 16) {
          const [r = 0, g = 0, b = 0] = [data[i], data[i + 1], data[i + 2]];
          if (r < 50 && g > 190 && b > 140 && b < 190) seen++;
        }
        return seen > 20;
      },
      (await page.screenshot()).toString("base64"),
    );
  await expect.poll(drawnSquare, { timeout: 15_000 }).toBe(true);
  await page.reload();
  await canvas.shown();
  await expect.poll(images, { timeout: 15_000 }).toBe(1);
  await expect.poll(drawnSquare, { timeout: 15_000 }).toBe(true);
});

test("BRD-07: a page with no script takes an agent's writes in place, its field, its scroll and the words being typed kept", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(60_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const rows = Array.from({ length: 60 }, (_, n) => `<p>Ligne ${n}</p>`).join("");
  // An empty paragraph, then a stray closing tag: the browser makes the same of both, the file does not.
  const write = (title: string, empty = "<p></p>") =>
    put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
      html: `<!doctype html><html><body style="margin:0;padding:40px"><h1>${title}</h1><p id="mots">Des mots</p><input id="champ">${empty}${rows}</body></html>`,
      title: "Accueil",
    });
  await write("Un");
  await canvas.open(seeded.boardId);
  const inside = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  const title = inside.locator("h1");
  await expect(title).toHaveText("Un", { timeout: 20_000 });
  // Laid from the machine or from its address, the first write leaves it on its address.
  await write("Deux");
  await expect(title).toHaveText("Deux", { timeout: 10_000 });
  await inside.locator("#champ").evaluate((field: HTMLInputElement) => {
    field.value = "saisi";
    document.documentElement.dataset.same = "1";
  });
  const words = inside.locator("#mots");
  const box = await words.boundingBox();
  if (!box) throw new Error("no box");
  const at = { x: box.x + box.width / 4, y: box.y + box.height / 2 };
  await page.mouse.move(at.x - 10, at.y);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('[data-board-layer="marks"] [data-boardy="selection"]')).toBeVisible();
  await page.mouse.dblclick(at.x, at.y);
  await expect(inside.locator("#mots[contenteditable]")).toHaveCount(1);
  await page.keyboard.type("ici");
  await write("Trois", "</p>");
  await expect(title).toHaveText("Trois", { timeout: 10_000 });
  // No two elements at one place of the file: a change of the one would be written on the other.
  const places = await inside
    .locator("[data-cb-at]")
    .evaluateAll((all) => all.map((one) => one.getAttribute("data-cb-at")));
  expect(new Set(places).size).toBe(places.length);
  await page.keyboard.type("là");
  await expect(words).toContainText("là");
  await expect(inside.locator("#champ")).toHaveValue("saisi");
  const edited = page.waitForResponse((answer) => answer.url().includes("/edits"));
  await page.keyboard.press("Escape");
  expect((await edited).status()).toBe(200);
  await expect(title).toHaveText("Trois");
  await expect(words).toContainText("ici");
});

test("BRD-07: a page its scripts move is laid again under the one shown, scrolled where it was", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(60_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  // Moved each frame, and as tall as its scripts make it, a moment after its load.
  const write = (title: string) =>
    put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
      html: `<!doctype html><html><body style="margin:0"><h1>${title}</h1><script>
        (function loop(n) { document.querySelector("h1").style.opacity = 0.5 + Math.sin(n / 10) / 2; requestAnimationFrame(() => loop(n + 1)); })(0);
        addEventListener("load", () => setTimeout(() => { document.body.style.height = "6000px"; }, 200));
      </script></body></html>`,
      title: "Accueil",
    });
  await write("Un");
  await canvas.open(seeded.boardId);
  const box = page.locator('[data-board-layer="live"] div:has(> iframe[title="Accueil"])');
  const inside = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  await expect(inside.locator("h1")).toHaveText("Un", { timeout: 20_000 });
  const scrolled = () => inside.locator("html").evaluate(() => scrollY);
  await expect
    .poll(async () => {
      await inside.locator("html").evaluate(() => scrollTo(0, 1500));
      return scrolled();
    })
    .toBe(1500);
  // A page shown at every frame, whatever is laid under it.
  await box.evaluate((one) => {
    const look = () => {
      const shown = [...one.querySelectorAll("iframe")].some((frame) => frame.dataset.shown);
      if (!shown) (one as HTMLElement).dataset.blank = "1";
      requestAnimationFrame(look);
    };
    look();
  });
  await write("Deux");
  await expect(inside.locator("h1")).toHaveText("Deux", { timeout: 10_000 });
  await expect.poll(scrolled).toBe(1500);
  await expect(box.locator("iframe")).toHaveCount(1);
  await expect(box).not.toHaveAttribute("data-blank");
});

test("at a glance, a video and what its page marks live take their presses; the rest selects the screen", async ({
  page,
  account,
  canvas,
}) => {
  // 17/12/2026: a video's play button, pressed at a glance, went to the board, never to the video.
  test.setTimeout(60_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const live = page.locator('[data-board-layer="live"]');
  const frame = live.locator('iframe[title="Accueil"]');
  await expect(frame).toBeVisible({ timeout: 20_000 });
  const before = await frame.getAttribute("src");
  await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
    html: '<!doctype html><html><body style="margin:0;display:grid;gap:40px;padding:80px"><div data-cb-live><button id="lire" style="width:240px;height:80px" onclick="this.textContent=\'En lecture\'">Lire</button></div><button id="autre" style="width:240px;height:80px" onclick="this.textContent=\'Cliqué\'">Autre</button></body></html>',
    title: "Accueil",
  });
  await expect.poll(() => frame.getAttribute("src"), { timeout: 10_000 }).not.toBe(before);
  const home = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  const play = home.locator("#lire");
  const other = home.locator("#autre");
  await expect(play).toBeVisible({ timeout: 15_000 });
  const slot = live.locator(`[data-screen="${seeded.home}"]`);
  const handed = () => slot.evaluate((el) => (el as HTMLElement).style.pointerEvents);
  const pointAt = async (target: typeof play) => {
    const box = await target.boundingBox();
    if (!box) throw new Error("no box");
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(at.x - 30, at.y - 30);
    await page.mouse.move(at.x, at.y, { steps: 6 });
    await expect.poll(handed).toBe("auto");
    return at;
  };
  const onPlay = await pointAt(play);
  await page.mouse.click(onPlay.x, onPlay.y);
  await expect(play).toHaveText("En lecture");
  const onOther = await pointAt(other);
  await page.mouse.click(onOther.x, onOther.y);
  await expect(other).toHaveText("Autre");
});

test("BRD-50: what is aimed at in a screen holds still under a resting hand, a trembling press selects it, and the hand plays its hovers", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  // A card that rises under the pointer, its link and its button each asking for a pointer of theirs.
  const card = (n: number) =>
    `<a class="card" id="c${n}" href="panier.html"><h2 id="t${n}">Carte <b>${n}</b></h2><p>Ce que la carte contient.</p><button id="b${n}"><svg width="16" height="16"><path d="M2 8h12" stroke="black"/></svg><span>Ouvrir</span></button></a>`;
  await seeded.write(
    "cartes.html",
    "Cartes",
    1000,
    undefined,
    `<style>body{margin:0;padding:24px;display:grid;gap:24px;font:16px/1.5 sans-serif}.card{display:block;padding:20px;background:#eee;color:inherit;transition:transform .1s;cursor:pointer}.card:hover{transform:translateY(-10px);background:#cde}button{display:flex;gap:8px;padding:10px 16px}</style>${card(1)}${card(2)}${card(3)}`,
  );
  await canvas.open(seeded.boardId);
  const live = page.locator('[data-board-layer="live"]');
  await expect(live.locator('iframe[title="Cartes"]')).toBeVisible({ timeout: 20_000 });
  const inside = page.frameLocator('[data-board-layer="live"] iframe[title="Cartes"]');
  const hover = page.locator('[data-board-layer="marks"] [data-boardy="hover"]');
  const selection = page.locator('[data-board-layer="marks"] [data-boardy="selection"]');
  const boxOf = async (target: Locator) => {
    const box = await target.boundingBox();
    if (!box) throw new Error("no box");
    return box;
  };
  const near = async (one: Locator, other: Locator) => {
    const [a, b] = [await boxOf(one), await boxOf(other)];
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.height - b.height));
  };
  // The board seen from afar: a page's pixel is less than the window's.
  const first = inside.locator("#c1");
  await expect(first).toBeVisible();
  const zoom = (await boxOf(first)).width / (await first.evaluate((el) => el.clientWidth));
  expect(zoom).toBeLessThan(0.9);

  // Its hand resting at the card's lower edge, shaking by a pixel: the card stays where it is, and
  // its outline with it.
  const card1 = await boxOf(first);
  const edge = { x: card1.x + card1.width * 0.8, y: card1.y + card1.height - 2 };
  await page.mouse.move(edge.x, edge.y - 6);
  await page.mouse.move(edge.x, edge.y, { steps: 4 });
  await expect(hover).toBeVisible();
  const places = await hover.evaluate(async (outline: HTMLElement) => {
    const seen = new Set<string>();
    for (let n = 0; n < 30; n++) {
      seen.add(`${outline.style.display} ${outline.style.top}`);
      await new Promise((done) => requestAnimationFrame(done));
    }
    return [...seen];
  });
  for (let n = 0; n < 12; n++) await page.mouse.move(edge.x + (n % 2), edge.y);
  expect(places).toHaveLength(1);
  expect(await near(first, hover)).toBeLessThan(2);
  expect(Math.abs((await boxOf(first)).y - card1.y)).toBeLessThan(0.5);
  // One look for the pointer, on a link, a button or words.
  const looks = new Set<string>();
  for (const id of ["#t1", "#b1", "#c1", "#t2"]) {
    const box = await boxOf(inside.locator(id));
    await page.mouse.move(box.x + 6, box.y + box.height / 2, { steps: 3 });
    looks.add(
      await inside.locator("html").evaluate(
        (_html, at) => getComputedStyle(document.elementFromPoint(at.x, at.y) as Element).cursor,
        await inside.locator(id).evaluate((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left + 6, y: r.top + r.height / 2 };
        }),
      ),
    );
  }
  expect(looks.size).toBe(1);

  // A press whose hand slides by three pixels of the window is a press: the title, its bold word
  // with it, then the button whole, not its icon.
  const trembling = async (target: Locator, at: number) => {
    const box = await boxOf(target);
    const [x, y] = [box.x + box.width * at, box.y + box.height / 2];
    await page.mouse.move(x, y, { steps: 3 });
    await page.mouse.down();
    await page.mouse.move(x + 3, y + 1);
    await page.mouse.up();
  };
  await trembling(inside.locator("#t2 b"), 0.5);
  await expect(selection).toBeVisible();
  await expect.poll(() => near(selection, inside.locator("#t2"))).toBeLessThan(2);
  await trembling(inside.locator("#b3 svg"), 0.5);
  await expect.poll(() => near(selection, inside.locator("#b3"))).toBeLessThan(2);
  // The secondary button opens the board's menu over a live page as over its picture.
  await page.mouse.click(edge.x, edge.y, { button: "right" });
  // It takes the keyboard from the page a moment after it shows.
  await expect(page.getByRole("menu")).toBeFocused();
  await page.keyboard.press("Escape");

  // Its key picks the hand though the page holds the keyboard since the press: its hovers play then,
  // and nothing in it is outlined.
  await trembling(inside.locator("#t2"), 0.2);
  await expect.poll(() => near(selection, inside.locator("#t2"))).toBeLessThan(2);
  await page.keyboard.press("h");
  await expect(
    page.getByRole("button", { name: t("en", "boards.board.tools.hand") }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(selection).toBeHidden();
  await page.mouse.move(edge.x, edge.y - 30);
  await page.mouse.move(edge.x, edge.y - 24, { steps: 4 });
  await expect
    .poll(() => first.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe("rgb(204, 221, 238)");
  await expect(hover).toBeHidden();
});

test("BRD-50: a screen just shown keeps the pointer, though the browser still tells the board of its moves", async ({
  page,
  account,
  canvas,
}) => {
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const live = page.locator('[data-board-layer="live"]');
  const frame = live.locator('iframe[title="Accueil"]');
  await expect(frame).toBeVisible({ timeout: 20_000 });
  const box = await frame.boundingBox();
  if (!box) throw new Error("no frame box");
  const slot = live.locator(`[data-screen="${seeded.home}"]`);
  const handed = () => slot.evaluate((el) => (el as HTMLElement).style.pointerEvents);
  await expect
    .poll(async () => {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + Math.random() * 9);
      return handed();
    })
    .toBe("auto");
  // Until a page just laid can be hit, the browser gives the board the move, on the page's frame: the
  // board took the pointer back at each, and handed it again at the next (production, 23/12/2026).
  await frame.evaluate((el) =>
    el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 1, clientY: 1 })),
  );
  expect(await handed()).toBe("auto");
});

test("a pinch over a screen whose page is on its way never zooms the page itself", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const live = page.locator('[data-board-layer="live"]');
  const frame = live.locator('iframe[title="Accueil"]');
  await expect(frame).toBeVisible({ timeout: 20_000 });
  const home = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  await expect(home.getByRole("heading", { name: "Accueil" })).toBeVisible();
  const box = await frame.boundingBox();
  if (!box) throw new Error("no frame box");
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // The pointer over its page, ready: the page takes it, at a glance.
  await page.mouse.move(at.x - 40, at.y - 40);
  await page.mouse.move(at.x, at.y, { steps: 8 });
  const slot = live.locator(`[data-screen="${seeded.home}"]`);
  const handed = () => slot.evaluate((el) => (el as HTMLElement).style.pointerEvents);
  await expect.poll(handed).toBe("auto");
  // Its file written again by an agent, a script in its head read from afar: its new document is
  // there, parsing held at that script, before the board's script at the end of its body.
  let release: () => void = () => undefined;
  await page.route("https://scripts.example.test/slow.js", (route) => {
    release = () => void route.fulfill({ contentType: "text/javascript", body: "" });
  });
  const before = await frame.getAttribute("src");
  await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
    html: '<!doctype html><html><head><script src="https://scripts.example.test/slow.js"></script></head><body><h1>Version 2</h1></body></html>',
    title: "Accueil",
  });
  await expect.poll(() => frame.getAttribute("src"), { timeout: 10_000 }).not.toBe(before);
  const src = await frame.getAttribute("src");
  await expect
    .poll(async () => (await (await frame.elementHandle())?.contentFrame())?.url())
    .toBe(src);
  // A trackpad's pinch there: left to that document, the browser zoomed the page itself.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.synthesizePinchGesture", {
    x: at.x,
    y: at.y,
    scaleFactor: 2,
    gestureSourceType: "mouse",
  });
  const scale = await page.evaluate(() => window.visualViewport?.scale ?? 1);
  release();
  expect(scale).toBe(1);
  // The pinch went to the board, which let the page go. Its new page there and ready, the pointer
  // moving over it hands it the pointer again.
  await expect(home.getByText("Version 2")).toBeVisible({ timeout: 10_000 });
  await page.mouse.move(at.x + 6, at.y + 6, { steps: 3 });
  await expect.poll(handed).toBe("auto");
});

test("the shell stops a pinch before it writes a page, and while that page's head holds it", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(60_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  await canvas.open(seeded.boardId);
  const frame = page.locator('[data-board-layer="live"] iframe[title="Accueil"]');
  await expect(frame).toBeVisible({ timeout: 20_000 });
  const origin = new URL((await frame.getAttribute("src")) ?? "").origin;
  const answer = await page.request.get(`/api/v1/boards/${seeded.boardId}/package-index`, {
    headers: { "x-organization-id": organizationId },
  });
  expect(answer.ok()).toBe(true);
  const shell: string = (await answer.json()).data.shell;
  let release: (() => void) | undefined;
  await page.route("https://scripts.example.test/held.js", (route) => {
    release = () => void route.fulfill({ contentType: "text/javascript", body: "" });
  });
  // A shell laid over the board, the pointer its own: as one laid for a screen glanced.
  await page.evaluate(
    (src) =>
      new Promise<void>((done) => {
        const f = document.createElement("iframe");
        f.id = "shell-probe";
        f.setAttribute("sandbox", "allow-scripts");
        f.style.cssText =
          "position:fixed;left:0;top:0;width:400px;height:400px;z-index:9999;border:0";
        f.onload = () => done();
        f.src = src;
        document.body.append(f);
      }),
    `${origin}${shell}`,
  );
  const cdp = await page.context().newCDPSession(page);
  const pinch = () =>
    cdp.send("Input.synthesizePinchGesture", {
      x: 200,
      y: 200,
      scaleFactor: 2,
      gestureSourceType: "mouse",
    });
  const scale = () => page.evaluate(() => window.visualViewport?.scale ?? 1);
  await pinch();
  expect(await scale()).toBe(1);
  // A page written into it, its head waiting for a script read from afar.
  await page.evaluate((base) => {
    const f = document.getElementById("shell-probe") as HTMLIFrameElement;
    const html =
      '<!doctype html><html><head><script src="https://scripts.example.test/held.js"></script></head><body><p>Écrite</p></body></html>';
    const bytes = new TextEncoder().encode(html).buffer;
    f.contentWindow?.postMessage(
      { type: "boardy:package", document: bytes, files: [], base },
      "*",
      [bytes],
    );
  }, `${origin}/`);
  await expect.poll(() => release !== undefined).toBe(true);
  await pinch();
  const after = await scale();
  release?.();
  expect(after).toBe(1);
});

test("a page the browser zoomed anyway is let back by a pinch out", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(60_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const cdp = await page.context().newCDPSession(page);
  // Zoomed by the browser, as a pinch over a page that guarded nothing left it.
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  await expect.poll(() => page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(2);
  // Where the board shows inside the part of the page still in view.
  await expect(canvas.surface).toBeInViewport();
  await cdp.send("Input.synthesizePinchGesture", {
    x: 120,
    y: 160,
    scaleFactor: 0.25,
    gestureSourceType: "mouse",
  });
  // Come back by steps, the browser may leave it a ten-millionth off.
  await expect.poll(() => page.evaluate(() => window.visualViewport?.scale ?? 1)).toBeCloseTo(1, 3);
});

/** A trackpad's pinch, as macOS sends it: above 1 zooms in. */
async function pinch(page: Page, at: { x: number; y: number }, scaleFactor: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.synthesizePinchGesture", {
    ...at,
    scaleFactor,
    gestureSourceType: "mouse",
  });
  await cdp.detach();
}

/** How much the browser zoomed the page itself, 1 at its own size. */
const pageScale = (page: Page) => page.evaluate(() => window.visualViewport?.scale ?? 1);

test("a pinch while a board loads never zooms the page itself", async ({ page, account }) => {
  test.setTimeout(60_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  // The renderer held on its way: the board's window is there, its canvas is not.
  let asked = false;
  const held: (() => void)[] = [];
  await page.route(CANVAS_WORKER, async (route) => {
    asked = true;
    await new Promise<void>((go) => held.push(go));
    await route.continue();
  });
  await page.goto(`/boards/${seeded.boardId}`);
  await expect.poll(() => asked, { timeout: 20_000 }).toBe(true);
  await pinch(page, { x: 600, y: 400 }, 2);
  const scale = await pageScale(page);
  for (const go of held) go();
  expect(scale).toBe(1);
});

test("the prototype's page is never zoomed by a pinch, and one zoomed anyway is let back over its screen", async ({
  page,
  account,
}) => {
  test.setTimeout(60_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await page.goto(`/boards/${seeded.boardId}/play`);
  const frame = page.locator('iframe[title="Accueil"]');
  await expect(frame).toBeVisible({ timeout: 20_000 });
  await expect(
    page.frameLocator('iframe[title="Accueil"]').getByRole("heading", { name: "Accueil" }),
  ).toBeVisible();
  // Beside its screen, on the dark ground.
  await pinch(page, { x: 12, y: 360 }, 2);
  expect(await pageScale(page)).toBe(1);
  // Zoomed while its screen's page was on its way, which stopped nothing yet: once there it stops
  // every pinch, the one that undoes the zoom included.
  const cdp = await page.context().newCDPSession(page);
  // No further: past the list of screens, the frame would stand out of the part in view.
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.5 });
  await expect.poll(() => pageScale(page)).toBe(1.5);
  const at = await page.evaluate(() => {
    const box = document.querySelector("iframe:not(.invisible)")?.getBoundingClientRect();
    const view = window.visualViewport;
    if (!box || !view) throw new Error("no frame in view");
    // A point of the frame inside the part of the page still in view.
    const x = Math.max(box.left, view.offsetLeft) + 20;
    const y = Math.max(box.top, view.offsetTop) + 20;
    // The gesture's place is in the page's pixels, scaled as it is sent.
    return { x: x - view.offsetLeft, y: y - view.offsetTop };
  });
  await pinch(page, at, 0.25);
  await expect.poll(() => pageScale(page)).toBe(1);
});

test("BRD-06: a note laid on a live screen shows over its page, and a double press opens its words", async ({
  page,
  account,
  canvas,
}) => {
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const live = page.locator('[data-board-layer="live"] iframe[title="Accueil"]');
  await expect(live).toHaveCSS("opacity", "1", { timeout: 20_000 });
  await page
    .getByRole("toolbar")
    .getByRole("button", { name: t("en", "boards.board.tools.sticky") })
    .click();
  const { words } = canvas;
  await expect(words).toBeVisible();
  await page.keyboard.type("Idée");
  await page.keyboard.press("Escape");
  const placed = () => sql()<{ x: number; y: number; w: number; h: number }[]>`
    select n.x, n.y, n.w, n.h from board_node n join board_page p on p.id = n.page_id
    where p.board_id = ${seeded.boardId} and n.object->>'kind' = 'shape'
  `;
  await expect.poll(async () => (await placed()).length).toBe(1);
  const [note] = await placed();
  const [box, screen] = [await live.boundingBox(), await screenOf(seeded.home)];
  if (!note || !box) throw new Error("no note, or no live page");
  const zoom = box.width / screen.w;
  const at = (x: number, y: number) => ({
    x: Math.round(box.x + (x - screen.x) * zoom),
    y: Math.round(box.y + (y - screen.y) * zoom),
  });
  // Dragged by its foot onto the first screen, whole.
  const foot = at(note.x + note.w / 2, note.y + note.h * 0.8);
  const over = at(screen.x + screen.w / 2, note.y + note.h * 0.8);
  await page.mouse.move(foot.x, foot.y);
  await page.mouse.down();
  await page.mouse.move(over.x, over.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await placed())[0]?.x ?? 0).toBeLessThan(note.x - 50);
  // The note's yellow, where the page was drawn over it: far less blue than the screen's ground.
  const blue = async () => {
    const shot = await page.screenshot({ clip: { ...over, width: 1, height: 1 } });
    return page.evaluate(
      async (bytes) => {
        const picture = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
        const ctx = new OffscreenCanvas(1, 1).getContext("2d");
        ctx?.drawImage(picture, 0, 0);
        return ctx?.getImageData(0, 0, 1, 1).data[2] ?? 255;
      },
      [...shot],
    );
  };
  await expect.poll(blue).toBeLessThan(200);
  await page.mouse.dblclick(over.x, over.y);
  await expect(words).toBeFocused();
});

test("BRD-07: a screen written again, and a part every screen includes, show anew within 2 seconds", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const bar = '<boardy-part src="parts/barre.html"></boardy-part>';
  await seeded.part("barre.html", "<nav>Barre 1</nav>");
  await seeded.write("accueil.html", "Accueil", 0, "panier.html", `${bar}<p>Version 1</p>`);
  await seeded.write("panier.html", "Panier", 500, "accueil.html", bar);
  await canvas.open(seeded.boardId);
  const live = page.locator('[data-board-layer="live"]');
  const home = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  const cart = page.frameLocator('[data-board-layer="live"] iframe[title="Panier"]');
  await expect(live.locator('iframe[title="Accueil"]')).toBeVisible({ timeout: 20_000 });
  await expect(home.getByText("Version 1")).toBeVisible();
  await expect(cart.getByText("Barre 1")).toBeVisible();

  // The screen written again: its frame shows the new file, never the one the origin cached.
  await seeded.write("accueil.html", "Accueil", 0, "panier.html", `${bar}<p>Version 2</p>`);
  await expect(home.getByText("Version 2")).toBeVisible({ timeout: 2_000 });

  // The part written again: every screen that includes it shows the new part.
  await seeded.part("barre.html", "<nav>Barre 2</nav>");
  await expect(home.getByText("Barre 2")).toBeVisible({ timeout: 2_000 });
  await expect(cart.getByText("Barre 2")).toBeVisible({ timeout: 2_000 });
});

/** The screens whose page this browser keeps (`lib/kept-screens.ts`), never making its store. */
function keptPages(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase | null>((done) => {
      const opened = indexedDB.open("boardy-screens", 1);
      opened.onupgradeneeded = () => opened.transaction?.abort();
      opened.onsuccess = () => done(opened.result);
      opened.onerror = () => done(null);
    });
    const none = { screens: [] as string[], files: 0, keys: [] as string[], kept: [] as string[] };
    if (!db) return none;
    if (!db.objectStoreNames.contains("documents")) {
      db.close();
      return none;
    }
    const read = <T>(store: string) =>
      new Promise<T[]>((done) => {
        const all = db.transaction(store).objectStore(store).getAll();
        all.onsuccess = () => done(all.result as T[]);
        all.onerror = () => done([]);
      });
    const [documents, files, bytes] = await Promise.all([
      read<{ screen: string; key: string }>("documents"),
      read("files"),
      new Promise<string[]>((done) => {
        const all = db.transaction("bytes").objectStore("bytes").getAllKeys();
        all.onsuccess = () => done(all.result.map(String));
        all.onerror = () => done([]);
      }),
    ]);
    db.close();
    return {
      screens: documents.map((one) => one.screen).sort(),
      files: files.length,
      keys: documents.map((one) => one.key).sort(),
      // The documents' bytes kept, by key: one version a screen.
      kept: bytes.flatMap((key) => (key.startsWith("d:") ? [key.slice(2)] : [])).sort(),
    };
  });
}

/**
 * An image's width in a screen's page, or 0 while the page is being laid again: its document,
 * replaced under a read, would fail the read rather than be read once more.
 */
const widthOf = (image: Locator) =>
  image.evaluate((img: HTMLImageElement) => img.naturalWidth).catch(() => 0);

/** A PNG of a side, one colour: what an asset's write changes, its width read in the page. */
function pngOf(side: 1 | 2): string {
  return side === 1
    ? "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="
    : "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
}

test("a page kept on the machine whose shell never loads is read from its address", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const live = page.locator('[data-board-layer="live"]');
  await expect(live.locator('iframe[title="Accueil"]')).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(async () => (await keptPages(page)).screens, { timeout: 20_000 })
    .toEqual([seeded.home, seeded.cart].sort());
  // The shell's address no longer served, as across a release: the shell says nothing.
  await page.route(/\/shell\/[0-9a-f]+\.html$/, (route) =>
    route.fulfill({ status: 404, body: "" }),
  );
  await page.reload();
  const home = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  await expect(home.getByRole("heading", { name: "Accueil" })).toBeVisible({ timeout: 20_000 });
  await expect(live.locator('iframe[title="Accueil"]')).toHaveAttribute("src", /\/accueil\.html/);
});

test("a page kept on the machine is written into the shell at the next visit, with no request to the screens' origin, and never shown stale", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(150_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await put(seeded.agent, `/api/v1/projects/${seeded.projectId}/assets/logo.png`, {
    mediaType: "image/png",
    data: pngOf(1),
  });
  await put(seeded.agent, `/api/v1/projects/${seeded.projectId}/assets/badge.png`, {
    mediaType: "image/png",
    data: pngOf(1),
  });
  await seeded.write(
    "accueil.html",
    "Accueil",
    0,
    "panier.html",
    '<img id="logo" src="assets/logo.png">',
  );
  // A page that builds a file's address as it runs: the shell cannot resolve it, its address can.
  await seeded.write(
    "panier.html",
    "Panier",
    500,
    "accueil.html",
    '<script>var i=new Image();i.id="built";i.src="assets/"+"badge.png";document.body.appendChild(i)</script>',
  );
  await canvas.open(seeded.boardId);
  const live = page.locator('[data-board-layer="live"]');
  await expect(live.locator('iframe[title="Accueil"]')).toBeVisible({ timeout: 20_000 });
  // The first visit lays each page from its address, and reads its package for the next.
  await expect
    .poll(async () => (await keptPages(page)).screens, { timeout: 20_000 })
    .toEqual([seeded.home, seeded.cart].sort());
  // The one file a page names, its logo: the other builds its address as it runs.
  await expect.poll(async () => (await keptPages(page)).files, { timeout: 20_000 }).toBe(1);

  const asked: string[] = [];
  page.on("request", (request) => {
    if (/\/b\/[^/]+\/(accueil\.html|assets\/logo\.png)/.test(request.url()))
      asked.push(request.url());
  });
  await page.reload();
  const home = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  await expect(home.getByRole("heading", { name: "Accueil" })).toBeVisible({ timeout: 20_000 });
  await expect(live.locator('iframe[title="Accueil"]')).toHaveAttribute(
    "src",
    /\/shell\/[0-9a-f]+\.html$/,
  );
  await expect.poll(() => widthOf(home.locator("#logo"))).toBe(1);
  expect(asked).toEqual([]);
  // The page that builds an address is laid from its address, where it loads.
  await expect(live.locator('iframe[title="Panier"]')).toHaveAttribute("src", /\/panier\.html/, {
    timeout: 10_000,
  });
  const cart = page.frameLocator('[data-board-layer="live"] iframe[title="Panier"]');
  await expect.poll(() => widthOf(cart.locator("#built"))).toBe(1);

  // A file written while its page is laid from the machine: the new one shows, never the old.
  await put(seeded.agent, `/api/v1/projects/${seeded.projectId}/assets/logo.png`, {
    mediaType: "image/png",
    data: pngOf(2),
  });
  await expect
    .poll(() => widthOf(home.locator("#logo")), {
      timeout: 10_000,
    })
    .toBe(2);
  // The screen written again: its new page shows within 2 seconds.
  const before = (await keptPages(page)).keys;
  await seeded.write(
    "accueil.html",
    "Accueil",
    0,
    "panier.html",
    '<p>Version 2</p><img id="logo" src="assets/logo.png">',
  );
  await expect(home.getByText("Version 2")).toBeVisible({ timeout: 2_000 });
  // Its new version kept in place of the old one, never beside it.
  await expect
    .poll(async () => (await keptPages(page)).keys, { timeout: 20_000 })
    .not.toEqual(before);
  const after = await keptPages(page);
  expect(after.kept).toEqual(after.keys);
});

test("exports: a section picked by its title pill as PDF, two screens picked by Shift-click as PNG", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const zone = crypto.randomUUID();
  const section = crypto.randomUUID();
  await call(page, organizationId, "POST", `/api/v1/pages/${seeded.pageId}/changes`, {
    changes: [
      { op: "create", id: zone, kind: "zone", name: "Jeu", x: 0, y: 1200, w: 1400, h: 1300 },
      {
        op: "create",
        id: section,
        kind: "section",
        parentId: zone,
        name: "Accueil",
        x: 40,
        y: 1240,
        w: 1300,
        h: 1220,
      },
    ],
  });
  const inside = await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/profil.html`, {
    html: html("Profil"),
    title: "Profil",
    pageId: seeded.pageId,
    parentId: section,
  });
  await canvas.open(seeded.boardId);
  const profil = page.locator(`[data-board-layer="live"] [data-screen="${inside.id}"]`);
  await expect(profil).toBeVisible({ timeout: 20_000 });

  // The section's pill sits in its corner, 8 px in: found from the screen it holds, drawn where it is.
  const box = await profil.boundingBox();
  if (!box) throw new Error("no screen box");
  const placed = await screenOf(inside.id);
  const zoom = box.width / placed.w;
  const pill = {
    x: box.x + (40 - placed.x) * zoom + 8 + 6,
    y: box.y + (1240 - placed.y) * zoom + 8 + 6,
  };
  await page.mouse.click(pill.x, pill.y);
  await page.getByRole("button", { name: t("en", "boards.board.more"), exact: true }).click();
  const sectionPdf = page.getByRole("menuitem", { name: t("en", "boards.exports.section") });
  await expect(sectionPdf).toBeEnabled();
  const pdf = page.waitForEvent("download", { timeout: 60_000 });
  await sectionPdf.click();
  await expect(page.getByText("The PDF is ready.")).toBeVisible({ timeout: 60_000 });
  expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/);
  await page.getByRole("button", { name: t("en", "boards.exports.dismiss") }).click();

  // Shift-click adds a screen to the selection.
  const home = await page
    .locator(`[data-board-layer="live"] [data-screen="${seeded.home}"]`)
    .boundingBox();
  const cart = await page
    .locator(`[data-board-layer="live"] [data-screen="${seeded.cart}"]`)
    .boundingBox();
  if (!home || !cart) throw new Error("no screen box");
  await page.mouse.click(home.x + home.width / 2, home.y + home.height / 2);
  await page.keyboard.down("Shift");
  await page.mouse.click(cart.x + cart.width / 2, cart.y + cart.height / 2);
  await page.keyboard.up("Shift");
  await page.getByRole("button", { name: t("en", "boards.board.more"), exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "The 2 chosen screens, PNG" })).toBeEnabled();
});

test("BRD-52, BRD-53: a screen selected offers what is done with it, beside it and by the secondary button, which the bare page answers too", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  await canvas.open(seeded.boardId);
  const cart = page.locator(`[data-board-layer="live"] [data-screen="${seeded.cart}"]`);
  await expect(cart.locator("iframe")).toBeAttached({ timeout: 20_000 });
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const menu = page.getByRole("menu");
  await page.mouse.click(area.x + 40, area.y + 120, { button: "right" });
  await expect(menu.getByRole("menuitem", { name: t("en", "boards.board.zoomFit") })).toBeVisible();
  // Shown a few milliseconds before it takes the keyboard: Escape pressed meanwhile reaches the board.
  await expect
    .poll(() => menu.evaluate((shown) => shown.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // Its name, above it, is the board's: its page takes no press there.
  const box = await cart.boundingBox();
  if (!box) throw new Error("no screen box");
  await page.mouse.click(box.x + 12, box.y - 8);
  const actions = page.getByRole("region", { name: t("en", "boards.board.screenActions.label") });
  await expect(
    actions.getByRole("button", { name: t("en", "boards.board.screenActions.comment") }),
  ).toBeVisible();
  await page.mouse.click(box.x + 12, box.y - 8, { button: "right" });
  await menu.getByRole("menuitem", { name: t("en", "boards.board.screenActions.play") }).click();
  await expect(page).toHaveURL(new RegExp(`screen=${seeded.cart}`));
  const beside = page.getByRole("region", { name: t("en", "boards.play.beside.title") });
  await expect(beside.locator('iframe[title="Panier"]')).toBeVisible();
});

test("BRD-41, BRD-50: a visitor of the public link uses a screen in place by a double press, sees it, and leaves it by its button", async ({
  page,
  account,
  newContext,
}) => {
  test.setTimeout(90_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const made = await page.request.fetch(`/api/v1/boards/${seeded.boardId}/public-link`, {
    method: "PUT",
    data: { enabled: true },
    headers: {
      origin: new URL(page.url()).origin,
      "x-organization-id": organizationId,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect(made.ok(), `PUT public-link: ${made.status()} ${await made.text()}`).toBe(true);
  const [row] = await sql()<{ token: string }[]>`
    select public_token as token from board where id = ${seeded.boardId}
  `;
  const visitor = await (await newContext()).newPage();
  await visitor.goto(`/shared/${row?.token}`);
  const cart = visitor.locator('[data-board-layer="live"] iframe[title="Panier"]');
  await expect(cart).toHaveAttribute("data-shown", "1", { timeout: 20_000 });
  const box = await cart.boundingBox();
  if (!box) throw new Error("no screen box");
  // Pointed at first, as a hand does: its page takes the pointer once it is ready.
  await visitor.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(
    visitor.locator(`[data-board-layer="live"] [data-screen="${seeded.cart}"]`),
  ).toHaveCSS("pointer-events", "auto");
  const back = visitor.getByRole("button", { name: t("en", "boards.board.useScreen.back") });
  // The page is told so by a message, which nothing shows a visitor: pressed again until it heard it.
  await expect(async () => {
    await visitor.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect(back).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await back.click();
  await expect(back).toBeHidden();
});

test("BRD-66: what does not hold in a screen is marked on its board and its map, gone once written again, never said to a visitor", async ({
  page,
  account,
  newContext,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const seeded = await seedScreens(page, organizationId);
  const { boardId } = seeded;
  await canvas.open(boardId);
  const cut = '<p style="width:80px;white-space:nowrap;overflow:hidden">Commander maintenant</p>';
  const said = ["text_unfit", "fix"]
    .map((kind) => t("en", `boards.board.drawnWarning.${kind}`))
    .join(" ");
  const mark = (on: Page) => on.getByRole("img", { name: said });

  // Written while the board is open: marked once drawn.
  await seeded.write("panier.html", "Panier", 500, "profil.html", cut);
  await expect(mark(page)).toBeVisible({ timeout: 20_000 });
  await mark(page).hover();
  await expect(page.getByRole("tooltip")).toHaveText(said);

  // Its link opens a screen nobody wrote: the map says which.
  await page.goto(`/boards/${boardId}/play?map=1`);
  const broken = page.getByRole("button", {
    name: /^A link leads nowhere: profil\.html\./,
  });
  await expect(broken).toBeVisible();

  // A visitor of the public link is shown the screens, and told nothing of it.
  const link = `/api/v1/boards/${boardId}/public-link`;
  const { token } = await apiWrite(page, organizationId, link, { enabled: true }, "PUT");
  const visitor = await (await newContext()).newPage();
  await visitor.goto(`/shared/${token}`);
  const shown = visitor.locator('[data-board-layer="live"] iframe[title="Panier"]');
  await expect(shown).toHaveAttribute("data-shown", "1", { timeout: 20_000 });
  await expect(mark(visitor)).toHaveCount(0);
  await visitor.goto(`/shared/${token}/play?map=1`);
  await expect(visitor.getByRole("button", { name: "Open Panier", exact: true })).toBeVisible();
  await expect(visitor.getByRole("button", { name: /leads nowhere/ })).toHaveCount(0);

  // The agent writes what was missing: nothing is marked any more, the board open.
  await canvas.open(boardId);
  await expect(mark(page)).toBeVisible();
  await seeded.write("panier.html", "Panier", 500, "profil.html");
  await expect(mark(page)).toHaveCount(0, { timeout: 20_000 });
  await seeded.write("profil.html", "Profil", 1000);
  await page.goto(`/boards/${boardId}/play?map=1`);
  await expect(
    page.getByRole("button", { name: "Open Panier, which leads to Profil", exact: true }),
  ).toBeVisible();
  await expect(broken).toHaveCount(0);
});
