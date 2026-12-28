import type { Page } from "@playwright/test";
import { CANVAS_WORKER, drag, viewOf } from "./board-canvas";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import { apiWrite, newBoard, paths, pressHistory, t } from "./helpers";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The zones and sections a board holds, as the database keeps them. */
async function nodesOf(
  boardId: string,
): Promise<(Box & { id: string; kind: string; parentId: string | null })[]> {
  return sql()<(Box & { id: string; kind: string; parentId: string | null })[]>`
    select n.id, n.kind, n.parent_id as "parentId", n.x, n.y, n.w, n.h
    from board_node n join board_page p on p.id = n.page_id
    where p.board_id = ${boardId} and n.archived_at is null
    order by n.depth
  `;
}

test("PRJ-04, BRD-01, BRD-03, BRD-04, BRD-10: a board made from its project's home holds a zone and a section, moved and kept", async ({
  page,
  account,
  canvas,
}) => {
  void account;
  test.setTimeout(90_000);
  const workers: string[] = [];
  page.on("request", (request) => {
    if (CANVAS_WORKER.test(new URL(request.url()).pathname)) workers.push(request.url());
  });

  await page.goto(paths.en.dashboard);
  await page.getByRole("button", { name: t("en", "projects.first.open") }).click();
  const first = page.getByRole("main").getByLabel(t("en", "projects.first.nameLabel"));
  await first.fill("Pomelo");
  await first.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Pomelo" })).toBeVisible();

  // PRJ-04: a project with no board offers its name field, inline; Enter opens the board.
  const name = page.getByLabel(t("en", "boards.grid.nameLabel"));
  await name.fill("Maquettes app");
  // The canvas is the board's alone: the project's home never opened one.
  expect(workers).toEqual([]);
  await name.press("Enter");
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]{36}/, { timeout: 15_000 });
  const boardId = /boards\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";

  // BRD-01: its first page is empty, and says how to fill it.
  await expect(page.getByText(t("en", "boards.board.emptyPage.title"))).toBeVisible();
  await canvas.shown();
  expect(workers).toHaveLength(1);
  // The board has the window: no shell behind it for the keyboard to walk through.
  await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);

  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  const o = { x: area.x + 200, y: area.y + 200 };

  // BRD-03: a zone, then a section inside it.
  await page.getByRole("button", { name: t("en", "boards.board.tools.section") }).click();
  await drag(page, [o.x, o.y], [o.x + 500, o.y + 360]);
  await page.getByRole("button", { name: t("en", "boards.board.tools.section") }).click();
  await drag(page, [o.x + 40, o.y + 60], [o.x + 340, o.y + 300]);
  await expect(page.getByText(/^Saved at /)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(t("en", "boards.board.emptyPage.title"))).toBeHidden();

  await expect
    .poll(async () => (await nodesOf(boardId)).map((n) => n.kind))
    .toEqual(["zone", "section"]);
  const [zone, section] = await nodesOf(boardId);
  if (!zone || !section) throw new Error("no zone or no section");
  expect(section.parentId).not.toBeNull();

  // Each title in its level's grey, as its section is: the zone's pill above it, the section's, one
  // level in, inside its corner.
  await expect
    .poll(() => canvas.paintedAs({ x: o.x + 6, y: o.y - 18 }, "--board-level-1"))
    .toBeLessThan(8);
  await expect
    .poll(() => canvas.paintedAs({ x: o.x + 40 + 12, y: o.y + 60 + 20 }, "--board-level-2"))
    .toBeLessThan(8);

  // BRD-03: a double press on the zone's title pill renames it in place, kept as typed.
  await page.getByRole("button", { name: t("en", "boards.board.tools.select") }).click();
  await page.mouse.dblclick(o.x + 12, o.y - 18);
  const naming = canvas.name;
  await expect(naming).toBeVisible();
  await naming.fill("Parcours");
  await page.keyboard.press("Enter");
  await expect(naming).toBeHidden();
  await expect
    .poll(
      async () =>
        (await sql()<{ name: string }[]>`select name from board_node where id = ${zone.id}`)[0]
          ?.name,
    )
    .toBe("Parcours");

  // BRD-04: the zone moves with the section it holds, grabbed by its name, since the edge
  // of what is selected resizes it.
  const grab: [number, number] = [o.x + 12, o.y - 18];
  await drag(page, grab, [grab[0] + 240, grab[1] + 120]);
  await expect
    .poll(async () => {
      const [z, s] = await nodesOf(boardId);
      return [z && z.x - zone.x, z && z.y - zone.y, s && s.x - section.x, s && s.y - section.y];
    })
    .toEqual([240, 120, 240, 120]);
  await expect(page.getByText(/^Saved at /)).toBeVisible();

  // Read again, the page draws them where they went, and sends nothing.
  await page.reload();
  await canvas.shown();
  await expect
    .poll(() => canvas.paintedAs({ x: o.x + 240 + 6, y: o.y + 120 - 18 }, "--board-level-1"))
    .toBeLessThan(8);
  const [z2, s2] = await nodesOf(boardId);
  expect([z2?.x, z2?.y, s2?.x, s2?.y]).toEqual([
    zone.x + 240,
    zone.y + 120,
    section.x + 240,
    section.y + 120,
  ]);
});

test("SHR-02: the board's Share shares the board alone, or its whole project", async ({
  page,
  account,
}) => {
  void account;
  await page.goto(paths.en.dashboard);
  await page.getByRole("button", { name: t("en", "projects.first.open") }).click();
  const first = page.getByRole("main").getByLabel(t("en", "projects.first.nameLabel"));
  await first.fill("Pomelo");
  await first.press("Enter");
  const name = page.getByLabel(t("en", "boards.grid.nameLabel"));
  await name.fill("Maquettes app");
  await name.press("Enter");
  await expect(page).toHaveURL(/\/boards\//);

  await page.getByRole("button", { name: t("en", "boards.board.share") }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "Share Maquettes app" })).toBeVisible();
  await sheet.getByRole("button", { name: t("en", "access.share.scope.project") }).click();
  await expect(sheet.getByRole("heading", { name: "Share Pomelo" })).toBeVisible();
});

/** A write of the API, as the signed-in person in the account's organization. */
async function write(
  page: Page,
  organizationId: string,
  path: string,
  data: unknown,
): Promise<{ id: string; page?: { id: string } }> {
  const answer = await page.request.post(path, {
    data,
    headers: {
      origin: new URL(page.url()).origin,
      "x-organization-id": organizationId,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
  expect(answer.ok(), `${path}: ${answer.status()}`).toBe(true);
  return (await answer.json()).data;
}

/** A project, its board, and on its page a zone holding a section that holds another, far from the origin. */
async function seedBoard(page: Page, organizationId: string, at = 0): Promise<string> {
  await page.goto(paths.en.dashboard);
  await page.getByRole("button", { name: t("en", "projects.first.open") }).click();
  const first = page.getByRole("main").getByLabel(t("en", "projects.first.nameLabel"));
  await first.fill("Pomelo");
  await first.press("Enter");
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const board = await write(page, organizationId, `/api/v1/projects/${projectId}/boards`, {
    name: "Maquettes app",
  });
  const [zone, outer, inner] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  await write(page, organizationId, `/api/v1/pages/${board.page?.id}/changes`, {
    changes: [
      { op: "create", id: zone, kind: "zone", name: "Onboarding", x: at, y: at, w: 1200, h: 800 },
      {
        op: "create",
        id: outer,
        kind: "section",
        parentId: zone,
        name: "Inscription",
        x: at + 40,
        y: at + 60,
        w: 800,
        h: 600,
      },
      {
        op: "create",
        id: inner,
        kind: "section",
        parentId: outer,
        name: "Profil",
        x: at + 80,
        y: at + 120,
        w: 400,
        h: 400,
      },
    ],
  });
  return board.id;
}

test("BRD-09: on a phone, the board is a list to read, and its canvas never opens", async ({
  page,
  account,
}) => {
  const workers: string[] = [];
  page.on("request", (request) => {
    if (CANVAS_WORKER.test(new URL(request.url()).pathname)) workers.push(request.url());
  });
  const boardId = await seedBoard(page, account.organization?.id ?? "");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/boards/${boardId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Maquettes app" })).toBeVisible();
  const zone = page.getByRole("region", { name: "Onboarding" });
  await expect(
    zone.getByRole("region", { name: "Inscription" }).getByRole("region", { name: "Profil" }),
  ).toBeVisible();
  await expect(zone.getByText(t("en", "boards.board.phone.emptySection"))).toBeVisible();
  await expect(page.locator("[data-board-canvas]")).toHaveCount(0);
  expect(workers).toEqual([]);
});

test("BRD-09: a computer's page zoomed to 200 % keeps the whole board", async ({
  page,
  account,
}) => {
  const boardId = await seedBoard(page, account.organization?.id ?? "");
  // What a 1280 px window shows at that zoom.
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto(`/boards/${boardId}`);
  await expect(page.locator("[data-board-canvas]")).toBeVisible();
  for (const control of ["share", "layers.open", "tools.rectangle"])
    await expect(
      page.getByRole("button", { name: t("en", `boards.board.${control}`), exact: true }),
    ).toBeInViewport({ ratio: 1 });
});

test("the first open frames the page's content, however far from the origin it lies", async ({
  page,
  account,
  canvas,
}) => {
  const boardId = await seedBoard(page, account.organization?.id ?? "", 60_000);
  await canvas.open(boardId);
  // The zone's fill is painted at the view's centre: the board did not open on empty space.
  await expect(canvas.surface).toBeVisible();
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  await expect
    .poll(() =>
      canvas.paintedAs({ x: area.x + area.width / 2, y: area.y + area.height / 2 }, "--backdrop"),
    )
    .toBeGreaterThan(2);
});

/** The three colours of the board below, which no frame's own palette holds. */
const INKS = { left: "#2b8a3e", right: "#1864ab", drawn: "#e8590c" } as const;

/**
 * In every picture the browser shows while `during` runs, how far apart, in pixels, the shape's
 * ends stand from the two zones they are drawn against. A picture that lacks one of the three
 * tells nothing, and is left out.
 */
async function gapsShown(page: Page, during: () => Promise<void>): Promise<number[]> {
  const shots: string[] = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
    shots.push(data);
    // The cast may have stopped by the time its last picture is answered.
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "png" });
  await during();
  await cdp.send("Page.stopScreencast");
  await cdp.detach();
  return page.evaluate(
    async ([shots, inks]) => {
      const gaps: number[] = [];
      for (const shot of shots) {
        const bytes = Uint8Array.from(atob(shot), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
        if (!pen) throw new Error("the browser gives no canvas to read a picture back with");
        pen.drawImage(bitmap, 0, 0);
        const { data, width } = pen.getImageData(0, 0, bitmap.width, bitmap.height);
        const across = (ink: string) => {
          const of = [1, 3, 5].map((at) => Number.parseInt(ink.slice(at, at + 2), 16));
          let from = width;
          let to = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (of.some((value, c) => Math.abs((data[i + c] ?? 0) - value) > 3)) continue;
            const x = (i / 4) % width;
            from = Math.min(from, x);
            to = Math.max(to, x + 1);
          }
          return to > 0 ? { from, to } : null;
        };
        const [left, right, drawn] = [across(inks.left), across(inks.right), across(inks.drawn)];
        if (left && right && drawn)
          gaps.push(Math.max(Math.abs(left.from - drawn.from), Math.abs(right.from - drawn.to)));
      }
      return gaps;
    },
    [shots, INKS] as const,
  );
}

test("the drawings and the zones keep one scale in every picture shown, however late the frames", async ({
  page,
  account,
  canvas,
}) => {
  const boardId = await seedBoard(page, account.organization?.id ?? "");
  const [stored] = await sql()<{ pageId: string }[]>`
    select id as "pageId" from board_page where board_id = ${boardId}
  `;
  // A shape drawn from the left edge of one zone to the left edge of another.
  const zone = { op: "create", kind: "zone", y: 2000, w: 700, h: 400 } as const;
  await write(page, account.organization?.id ?? "", `/api/v1/pages/${stored?.pageId}/changes`, {
    changes: [
      { ...zone, id: crypto.randomUUID(), name: "Gauche", color: INKS.left, x: 0 },
      { ...zone, id: crypto.randomUUID(), name: "Droite", color: INKS.right, x: 2000 },
      {
        op: "create",
        id: crypto.randomUUID(),
        kind: "object",
        object: { kind: "shape", shape: "rectangle", fill: INKS.drawn },
        color: INKS.drawn,
        x: 0,
        y: 1500,
        w: 2000,
        h: 300,
      },
    ],
  });
  await page.addInitScript(() => {
    // The first look's cover, lifted: on a heavy board it leaves while the page still settles.
    const bare = new CSSStyleSheet();
    bare.replaceSync("[data-board-loading] { visibility: hidden }");
    document.adoptedStyleSheets.push(bare);
    // A busy graphics card: the page's own work goes on, its frames come late.
    const next = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    const waiting = new Map<number, number>();
    window.requestAnimationFrame = (draw) => {
      const id = window.setTimeout(() => waiting.set(id, next(draw)), 200);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      window.clearTimeout(id);
      cancel(waiting.get(id) ?? 0);
    };
  });

  const opening = await gapsShown(page, async () => {
    await canvas.open(boardId);
    await viewOf(page);
    // Its last frames, late as they are.
    await page.waitForTimeout(1_000);
  });
  expect(opening.length).toBeGreaterThan(0);
  expect(Math.max(...opening), `as it opens: ${opening}`).toBeLessThanOrEqual(3);

  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.mouse.move(width / 2, height / 2);
  await page.keyboard.down("Control");
  const zooming = await gapsShown(page, async () => {
    // Closer, then back: any further out, a title too narrow for its zone moves aside.
    for (let step = 0; step < 16; step++) {
      await page.mouse.wheel(0, step % 8 < 4 ? -20 : 20);
      await page.waitForTimeout(60);
    }
    await page.waitForTimeout(1_000);
  });
  await page.keyboard.up("Control");
  expect(zooming.length).toBeGreaterThan(0);
  expect(Math.max(...zooming), `as it is zoomed: ${zooming}`).toBeLessThanOrEqual(3);
});

test("a board's page reaches no host but ours, web push configured", async ({
  page,
  account,
  canvas,
}) => {
  const boardId = await seedBoard(page, account.organization?.id ?? "");
  // From here: the home it was made from shows the library's pictures, which have an origin of their own.
  await page.goto("about:blank");
  const hosts = new Set<string>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol.startsWith("ws"))
      hosts.add(url.origin);
  });
  const opened = await page.goto(`/boards/${boardId}`);
  // Web push is configured: the policy names Firebase's hosts, which the board must still never reach.
  expect(opened?.headers()["content-security-policy"]).toContain(
    "https://firebaseinstallations.googleapis.com",
  );
  await canvas.shown();
  const area = await page.locator("[data-board-canvas]").boundingBox();
  if (!area) throw new Error("no canvas box");
  await page.getByRole("button", { name: t("en", "boards.board.tools.section") }).click();
  await drag(page, [area.x + 900, area.y + 200], [area.x + 1100, area.y + 400]);
  await expect(page.getByText(/^Saved at /)).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: t("en", "boards.board.share") }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  // The sheet's list read: every request the board and its sheet make has gone.
  await expect(page.getByRole("dialog").getByText(t("en", "access.share.who"))).toBeVisible();
  // The API is reached through the app's own origin (`/api`), never from the browser directly.
  const ours = new URL(page.url()).origin;
  expect([...hosts].filter((host) => host !== ours)).toEqual([]);
});

test("BRD-21, BRD-22: a zone moved, ⌘Z puts it back for good, ⇧⌘Z moves it again", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const boardId = await seedBoard(page, account.organization?.id ?? "");
  await canvas.open(boardId);
  const undo = page.getByRole("button", { name: t("en", "boards.board.undo"), exact: true });
  const redo = page.getByRole("button", { name: t("en", "boards.board.redo"), exact: true });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  const [zone] = await nodesOf(boardId);
  if (!zone) throw new Error("no zone");

  // The zone, grabbed by its left edge halfway down, moves with all it holds.
  const edge = await onScreen(page, { x: zone.x + 1, y: zone.y + 400 });
  await drag(page, [edge.x, edge.y], [edge.x + 200, edge.y + 100]);
  await expect
    .poll(async () => (await nodesOf(boardId))[0]?.x, { timeout: 10_000 })
    .not.toBe(zone.x);
  const moved = (await nodesOf(boardId))[0];
  await expect(undo).toBeEnabled();

  await pressHistory(page, "undo");
  await expect
    .poll(async () => (await nodesOf(boardId)).map((n) => [n.x, n.y]), { timeout: 10_000 })
    .toEqual(nodesOfBefore(zone).map((n) => [n.x, n.y]));
  await expect(redo).toBeEnabled();

  await pressHistory(page, "redo");
  await expect
    .poll(async () => [(await nodesOf(boardId))[0]?.x, (await nodesOf(boardId))[0]?.y], {
      timeout: 10_000,
    })
    .toEqual([moved?.x, moved?.y]);

  // “Undo” in the bar does as ⌘Z; a reload keeps the page as it was left, and forgets the steps.
  await undo.click();
  await expect.poll(async () => (await nodesOf(boardId))[0]?.x, { timeout: 10_000 }).toBe(zone.x);
  await expect(page.getByText(/^Saved at /)).toBeVisible({ timeout: 10_000 });
  await page.reload();
  await canvas.shown();
  expect((await nodesOf(boardId))[0]?.x).toBe(zone.x);
  await expect(undo).toBeDisabled();
});

test("BRD-51: a page renamed in place and from its menu, sent to the archives once confirmed, the last one staying", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(60_000);
  const organizationId = account.organization?.id ?? "";
  const { board } = await newBoard(page, organizationId);
  await apiWrite(page, organizationId, `/api/v1/boards/${board.id}/pages`, {
    name: "Panier",
    position: 1,
  });
  const kept = () =>
    sql()<{ name: string; archived: boolean }[]>`
      select name, archived_at is not null as archived from board_page
      where board_id = ${board.id} order by position
    `.then((pages) => pages.map(({ name, archived }) => (archived ? `${name}, archivée` : name)));
  const said = (key: string, name = "") =>
    t("en", `boards.board.pageTab.${key}`).replace("{name}", name);
  const tab = (name: string) => page.getByRole("button", { name, exact: true });
  const field = page.getByRole("textbox", { name: said("name") });
  await canvas.open(board.id);

  // Escape leaves the name as it was; Enter keeps the one typed, its ends trimmed.
  const [first = ""] = await kept();
  await tab(first).dblclick();
  await expect(field).toBeFocused();
  await field.fill("Jamais");
  await field.press("Escape");
  await expect(tab(first)).toBeVisible();
  await tab(first).dblclick();
  await field.fill("  Accueil ");
  await field.press("Enter");
  await expect(tab("Accueil")).toHaveAttribute("aria-current", "page");
  await expect.poll(kept).toEqual(["Accueil", "Panier"]);

  // From its menu, which its context menu opens too, the name typed is kept as the field is left.
  await tab("Accueil").click({ button: "right" });
  await page.getByRole("menuitem", { name: said("rename") }).click();
  await expect(field).toBeFocused();
  await field.fill("Vitrine");
  await tab("Panier").click();
  await expect.poll(kept).toEqual(["Vitrine", "Panier"]);
  await expect(tab("Panier")).toHaveAttribute("aria-current", "page");

  // Refused in the confirmation, it stays; confirmed, the board opens the page left, which stays.
  const asked = page.getByRole("alertdialog", { name: said("archiveTitle", "Panier") });
  const archive = async () => {
    await page.getByRole("button", { name: said("menu", "Panier") }).click();
    await page.getByRole("menuitem", { name: said("archive") }).click();
    await expect(asked).toBeVisible();
  };
  await archive();
  await page.keyboard.press("Escape");
  await expect(asked).toBeHidden();
  await expect(tab("Panier")).toBeFocused();
  await archive();
  await asked.getByRole("button", { name: said("archive") }).click();
  await expect(tab("Vitrine")).toHaveAttribute("aria-current", "page");
  await expect(tab("Panier")).toHaveCount(0);
  expect(await kept()).toEqual(["Vitrine", "Panier, archivée"]);
  await page.getByRole("button", { name: said("menu", "Vitrine") }).click();
  await expect(page.getByRole("menuitem", { name: said("archive") })).toBeDisabled();
});

/** The seeded board's nodes as they stood before any gesture. */
function nodesOfBefore(zone: Box): Box[] {
  return [
    { x: zone.x, y: zone.y, w: 1200, h: 800 },
    { x: zone.x + 40, y: zone.y + 60, w: 800, h: 600 },
    { x: zone.x + 80, y: zone.y + 120, w: 400, h: 400 },
  ];
}

/** A point of the page in the window, through the camera the board settled on and keeps (`board-view`). */
async function onScreen(
  page: Page,
  at: { x: number; y: number },
): Promise<{ x: number; y: number }> {
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("board-view")?.includes("zoom") ?? false))
    .toBe(true);
  return page.evaluate((point) => {
    const host = document.querySelector<HTMLElement>("[data-board-canvas]");
    const box = host?.getBoundingClientRect();
    const kept = JSON.parse(localStorage.getItem("board-view") ?? "{}") as {
      state?: { cameras?: Record<string, { x: number; y: number; zoom: number }> };
    };
    const camera = Object.values(kept.state?.cameras ?? {})[0];
    if (!box || !camera) throw new Error("no view");
    return {
      x: box.left + (point.x + camera.x) * camera.zoom,
      y: box.top + (point.y + camera.y) * camera.zoom,
    };
  }, at);
}
