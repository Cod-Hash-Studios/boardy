import { FAR, farTileName } from "@app/types/modules/screens/far";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { attemptStopping } from "../../common/job-context";
import { type Grant, type Tx, withTransaction } from "../../db/tenant";
import { drawPng, drawWebp } from "../../integrations/headless-browser";
import {
  findBoard,
  findNode,
  findPage,
  livePagesOf,
  lockBoard,
  type NodeRow,
  shownNodesOf,
} from "../boards";
import { announce } from "../realtime";
import { boardFileUrl } from "./addresses";
import { type Drawn, drawingsOver, drawingsSvg } from "./drawings";
import { escapeHtml } from "./markup";
import {
  boardFilesByKey,
  dropTile,
  findSectionImage,
  previewsOf,
  type ScreenRow,
  screensOfPages,
  sheetsOfPages,
  tilesOfPages,
  upsertPreview,
  upsertSectionImage,
  upsertSheet,
  upsertTile,
} from "./queries";
import { storeFile, tokenOf } from "./service/common";
import { sameSheet, sheetLayout, tilePlans } from "./sheet";
import { html, RUN_MS, servingWith } from "./work";

/** The jobs' work on what holds several screens: a page's far view, a board's preview, a section's image. */

const PREVIEW_WIDTH = 640;

/** The screens a layout reads from their image where a thumbnail would do and none is drawn yet. */
const LAYOUT_IMAGES = 120;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The board's colours on the light theme (`globals.css`, `--backdrop` and `--board-level-1` to `4`),
 * and how strongly a zone or a section wears its own over its level's (`canvas/theme.ts`): a page of
 * ours reads no stylesheet of the app's.
 */
const GROUND = "#f3f2f0";
const LEVELS = ["#ffffff", "#fbfaf7", "#f3f2f0", "#e9e8e4"] as const;
const WORN = { zone: "12%", section: "16%" } as const;

function fillOf({ kind, depth, color }: NodeRow): string {
  const level = LEVELS[Math.min(depth, LEVELS.length - 1)] ?? GROUND;
  const worn = kind === "zone" ? WORN.zone : WORN.section;
  return color ? `color-mix(in srgb, ${color} ${worn}, ${level})` : level;
}

/** A layout drawn at a width: its zones and sections as the board shows them, its screens' images, each name above. */
function layoutPage(
  token: string,
  nodes: readonly NodeRow[],
  screens: readonly ScreenRow[],
  width: number,
  {
    air = 0,
    over = () => "",
  }: {
    /** The share of its longer side left around it, no less than a title's room. */
    air?: number;
    /** What is drawn over them, in the layout's frame. */
    over?: (frame: Box) => string;
  } = {},
): { body: string; height: number } | null {
  const boxes: Box[] = [...nodes, ...screens];
  if (boxes.length === 0) return null;
  const held = around(boxes);
  const room = air && Math.max(48, Math.max(held.w, held.h) * air);
  const left = held.x - room;
  const top = held.y - Math.max(24, room);
  const right = held.x + held.w + room;
  const bottom = held.y + held.h + room;
  const scale = width / Math.max(1, right - left);
  const at = (box: Box) =>
    `left:${(box.x - left) * scale}px;top:${(box.y - top) * scale}px;width:${box.w * scale}px;height:${box.h * scale}px`;
  let whole = 0;
  const parts = [
    ...nodes
      .filter((node) => node.kind !== "object")
      .map(
        (node) =>
          `<div style="position:absolute;${at(node)};border-radius:${8 * scale}px;background:${fillOf(node)}"></div>`,
      ),
    ...screens.map((screen) => {
      // Drawn no wider than its thumbnail, a screen is read from it: a page of a thousand screens
      // is then a few megabytes to lay out, where their images were a hundred and timed the
      // drawing out. One with no thumbnail yet is read from its image, a bounded number of them.
      const small = screen.w * scale <= SCREEN_LIMITS.thumbWidth;
      // By its size alone: a page of ours reads an image whatever it is stored as (`origin.ts`).
      const file =
        small && screen.imageThumbKey
          ? "thumb"
          : screen.imageKey && (!small || ++whole <= LAYOUT_IMAGES)
            ? "small"
            : null;
      const image = file
        ? `<img src="${boardFileUrl(token, `images/${screen.id}/${file}`)}" style="width:100%;height:100%;object-fit:cover;object-position:top" alt="">`
        : "";
      const label = `<div style="position:absolute;left:0;bottom:100%;margin-bottom:${4 * scale}px;font:${Math.max(6, 11 * scale)}px/1.2 system-ui,sans-serif;color:#5c5c5c;white-space:nowrap;overflow:hidden;max-width:100%">${escapeHtml(screen.title)}</div>`;
      return `<div style="position:absolute;${at(screen)};background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.06)">${label}${image}</div>`;
    }),
  ];
  const height = Math.ceil((bottom - top) * scale) + 8;
  const drawn = over({ x: left, y: top, w: width / scale, h: height / scale });
  return {
    body: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:${GROUND}}</style></head><body><div style="position:relative;width:${width}px;height:${height}px">${parts.join("")}${drawn}</div></body></html>`,
    height,
  };
}

/** The quality a page's far view is encoded at: thumbnails seen small, where its loss shows nowhere. */
const SHEET_QUALITY = 80;

/** A page of ours that lays pictures out, each at its place, on white. */
const laidOut = (pictures: string) =>
  html(
    `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}img{position:absolute;display:block}</style></head><body>${pictures}</body></html>`,
  );

/**
 * Records a picture drawn of a page or of a section, its board locked first. The row's foreign keys
 * lock that page or that section before the board, against the order a screen's write takes them in
 * (`db/tables.ts`): left to them, the two deadlock. A board gone since it was drawn records nothing.
 */
export async function recordDrawn(
  grant: Grant,
  boardId: string,
  record: (tx: Tx) => Promise<void>,
): Promise<void> {
  await withTransaction(async (tx) => {
    if (await lockBoard(grant, boardId, tx)) await record(tx);
  });
}

/**
 * Each live page of the board, its far view drawn again where a screen moved, was added or was
 * drawn since the last (`./sheet.ts`): its one picture of every thumbnail, laid out as on the
 * page, then the tiles of its finer levels, those alone whose screens changed. Answers whether
 * tiles are still owed, a run's time spent: the job then asks for another.
 */
export async function drawPageSheets(grant: Grant, boardId: string): Promise<boolean> {
  const board = await findBoard(grant, boardId);
  if (!board || board.archivedAt) return false;
  const pages = await livePagesOf(grant, [boardId]);
  const ids = pages.map((page) => page.id);
  const held = new Map((await sheetsOfPages(grant, ids)).map((sheet) => [sheet.pageId, sheet]));
  const drawn = await tilesOfPages(grant, ids);
  const token = tokenOf(grant, board);
  const began = Date.now();
  for (const page of pages) {
    if (attemptStopping()) return true;
    const layout = sheetLayout(await screensOfPages(grant, [page.id]));
    if (!layout) continue;
    if (!sameSheet(held.get(page.id)?.screens, layout.screens)) {
      const webp = await drawWebp(
        {
          url: boardFileUrl(token, "__sheet.html"),
          serve: servingWith(
            new Map([
              [
                "__sheet.html",
                laidOut(
                  layout.screens
                    .map(
                      (screen) =>
                        `<img src="${boardFileUrl(token, `images/${screen.id}/thumb`)}" style="left:${screen.px}px;top:${screen.py}px;width:${screen.pw}px;height:${screen.ph}px" alt="">`,
                    )
                    .join(""),
                ),
              ],
            ]),
          ),
          width: layout.width,
          height: layout.height,
          scale: 1,
        },
        SHEET_QUALITY,
      );
      const stored = await storeFile(grant, "screens.image", webp, "image/webp");
      await recordDrawn(grant, boardId, (tx) =>
        upsertSheet(
          grant,
          { pageId: page.id, boardId, imageKey: stored.key, screens: layout.screens },
          tx,
        ),
      );
    }
    // Its finer levels: each tile whose screens stand as it shows them is left as it is.
    const plans = tilePlans(layout.screens);
    const mine = drawn.filter((tile) => tile.pageId === page.id);
    const shows = new Map(
      mine.map((tile) => [farTileName(tile.level, tile.col, tile.row), tile.digest]),
    );
    for (const tile of mine)
      if (!plans.has(farTileName(tile.level, tile.col, tile.row)))
        await withTransaction((tx) => dropTile(grant, tile, tx));
    for (const [name, plan] of plans) {
      if (shows.get(name) === plan.digest) continue;
      if (attemptStopping() || Date.now() - began > RUN_MS) return true;
      const webp = await drawWebp(
        {
          url: boardFileUrl(token, "__tile.html"),
          serve: servingWith(
            new Map([
              [
                "__tile.html",
                laidOut(
                  plan.screens
                    .map(
                      (screen) =>
                        `<img src="${boardFileUrl(token, `images/${screen.id}/${screen.source}`)}" style="left:${screen.left}px;top:${screen.top}px;width:${screen.width}px;height:${screen.height}px" alt="">`,
                    )
                    .join(""),
                ),
              ],
            ]),
          ),
          width: FAR.tile,
          height: FAR.tile,
          scale: 1,
        },
        SHEET_QUALITY,
      );
      const stored = await storeFile(grant, "screens.image", webp, "image/webp");
      await recordDrawn(grant, boardId, (tx) =>
        upsertTile(
          grant,
          {
            pageId: page.id,
            boardId,
            level: plan.level,
            col: plan.col,
            row: plan.row,
            imageKey: stored.key,
            digest: plan.digest,
          },
          tx,
        ),
      );
    }
  }
  return false;
}

/** PRJ-08: the board's first page, its layout and its screens' images, drawn into its preview. */
export async function drawBoardPreview(grant: Grant, boardId: string): Promise<void> {
  const board = await findBoard(grant, boardId);
  if (!board || board.archivedAt) return;
  const [page] = await livePagesOf(grant, [boardId]);
  if (!page) return;
  const [nodes, screens] = await Promise.all([
    shownNodesOf(grant, [page.id]),
    screensOfPages(grant, [page.id]),
  ]);
  // A person's capture is the board as their browser showed it: it stands until the board, or a
  // screen's image, changed after it, which is a change no browser was there to capture.
  const [held] = await previewsOf(grant, [boardId]);
  const changedAt = Math.max(
    board.lastChangedAt.getTime(),
    ...screens.map((screen) => screen.imageDrawnAt?.getTime() ?? 0),
  );
  if (held?.capturedAt && held.capturedAt.getTime() >= changedAt) return;
  const token = tokenOf(grant, board);
  // Framed as the browser's own picture of the page is (`canvas/page-area.ts`).
  const layout = layoutPage(token, nodes, screens, PREVIEW_WIDTH, { air: 0.04 });
  if (!layout) return;
  const url = boardFileUrl(token, "__preview.html");
  const png = await drawPng({
    url,
    serve: servingWith(new Map([["__preview.html", html(layout.body)]])),
    width: PREVIEW_WIDTH,
    height: Math.min(layout.height, 4 * PREVIEW_WIDTH),
    scale: 1,
  });
  const stored = await storeFile(grant, "screens.image", png, "image/png");
  await withTransaction(async (tx) => {
    await upsertPreview(grant, boardId, stored.key, tx);
    announce([{ grant, action: "preview.drawn", targetId: boardId, boards: [board] }]);
  });
}

/** What a section shows: its nodes with those it holds, its screens, the drawings over them. */
interface SectionHeld {
  section: NodeRow;
  nodes: NodeRow[];
  screens: ScreenRow[];
  drawings: Drawn[];
}

/** The box around boxes. */
function around(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
    h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
  };
}

/**
 * The section's screens and those of the sections it holds, at any depth, in the page's order, and
 * what is drawn over them.
 */
export async function screensOfSection(grant: Grant, nodeId: string): Promise<SectionHeld | null> {
  const section = await findNode(grant, nodeId);
  if (!section || section.kind === "object" || section.archivedAt) return null;
  const nodes = await shownNodesOf(grant, [section.pageId]);
  if (!nodes.some((node) => node.id === nodeId)) return null;
  const inside = new Set([nodeId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const node of nodes) {
      if (node.parentId && inside.has(node.parentId) && !inside.has(node.id)) {
        inside.add(node.id);
        grew = true;
      }
    }
  }
  const screens = (await screensOfPages(grant, [section.pageId])).filter(
    (screen) => screen.parentNodeId !== null && inside.has(screen.parentNodeId),
  );
  const held = nodes.filter((node) => node.kind !== "object" && inside.has(node.id));
  const drawings = drawingsOver(
    nodes.flatMap(({ object, ...node }) => (object ? [{ ...node, object }] : [])),
    around([...held, ...screens]),
  );
  return { section, nodes: held, screens, drawings };
}

/** What a section's image is drawn from: its fills, its screens' images and places, and what is drawn over them. */
export function sectionDigest({ screens, nodes, drawings }: SectionHeld): string {
  const parts = [
    ...nodes.map((node) => `${node.id}:${node.x},${node.y},${node.w},${node.h}:${fillOf(node)}`),
    ...screens.map(
      (screen) =>
        `${screen.id}:${screen.imageDrawnAt?.getTime()}:${screen.x},${screen.y},${screen.w},${screen.h}:${screen.title}`,
    ),
    ...drawings.map((one) =>
      JSON.stringify([one.id, one.x, one.y, one.w, one.h, one.color, one.object]),
    ),
  ];
  return new Bun.CryptoHasher("sha256").update(parts.join("|")).digest("hex");
}

/** A section's image: its screens laid out as on the page, what is drawn over them, 1280 wide. */
export async function drawSectionImage(grant: Grant, nodeId: string): Promise<void> {
  const found = await screensOfSection(grant, nodeId);
  if (!found) return;
  const digest = sectionDigest(found);
  const before = await findSectionImage(grant, nodeId);
  if (before?.digest === digest) return;
  const page = await findPage(grant, found.section.pageId);
  const board = page ? await findBoard(grant, page.boardId) : null;
  if (!board) return;
  const token = tokenOf(grant, board);
  const keys = found.drawings.flatMap(({ object }) =>
    object.kind === "image" ? object.fileKey : [],
  );
  const files = new Map(
    (await boardFilesByKey(grant, board.id, keys)).map((file) => [String(file.fileKey), file.id]),
  );
  const layout = layoutPage(token, found.nodes, found.screens, SCREEN_LIMITS.largeWidth, {
    over: (frame) =>
      drawingsSvg(found.drawings, frame, (fileKey) => {
        const id = files.get(fileKey);
        return id ? boardFileUrl(token, `files/${id}`) : null;
      }),
  });
  if (!layout) return;
  const png = await drawPng({
    url: boardFileUrl(token, "__section.html"),
    serve: servingWith(new Map([["__section.html", html(layout.body)]])),
    width: SCREEN_LIMITS.largeWidth,
    height: Math.min(layout.height, 8 * SCREEN_LIMITS.largeWidth),
    scale: 1,
  });
  const stored = await storeFile(grant, "screens.image", png, "image/png");
  await recordDrawn(grant, board.id, (tx) =>
    upsertSectionImage(
      grant,
      { nodeId, boardId: board.id, imageKey: stored.key, digest, width: SCREEN_LIMITS.largeWidth },
      tx,
    ),
  );
}
