import type { ExportFailure } from "@app/types/modules/screens/enums";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { strToU8, zipSync } from "fflate";
import { attemptStopping } from "../../common/job-context";
import { drain, rowsRead } from "../../db/batch";
import { type Grant, withTransaction } from "../../db/tenant";
import { drawPdf } from "../../integrations/headless-browser";
import { findBoard, livePagesOf, type NodeRow, shownNodesOf } from "../boards";
import { announce } from "../realtime";
import { boardFileUrl } from "./addresses";
import { familyFiles, fontFile } from "./font-mirror";
import { besideOf } from "./html";
import { withoutIds } from "./ids";
import { escapeHtml } from "./markup";
import type { Served } from "./origin";
import { resolveParts } from "./parts";
import {
  assetsOfProject,
  boardFilesByKey,
  deleteExpiredExports,
  type ExportRow,
  findExport,
  findVariables,
  finishExport,
  partsOfBoard,
  type ScreenRow,
  screensById,
  screensOfBoard,
  screensOfPages,
} from "./queries";
import { readFile, storeFile, tokenOf } from "./service/common";
import { inState } from "./states";
import { drawScreen, html, servingWith } from "./work";
import { screensOfSection } from "./work-layouts";

/** The jobs' work on exports: images, a PDF or an archive, packed whole and kept a day. */

const zipOf = (files: Record<string, Uint8Array>) => zipSync(files, { level: 6 });

/** An export's memory's bound: what it gathers is counted, and the export failed past the cap. */
function gathering() {
  let gathered = 0;
  return (bytes: number) => {
    gathered += bytes;
    if (gathered > EXPORT_BOUND.bytes) throw new ExportTooLarge();
  };
}

/** `home.html` gives `home`. */
const baseOf = (path: string) => path.replace(/\.html$/, "");

/** PNGs at twice their size: one alone, or a zip of them. */
async function exportPng(grant: Grant, row: ExportRow, ids: readonly string[]) {
  const board = await findBoard(grant, row.boardId);
  if (!board) return null;
  const token = tokenOf(grant, board);
  // In the order asked, the page's: 01, 02, 03 in the zip as on the board.
  const order = new Map(ids.map((id, index) => [id, index]));
  const screens = (await screensById(grant, ids))
    .filter((screen) => screen.boardId === row.boardId)
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  if (screens.length === 0) return null;
  const count = gathering();
  const files: Record<string, Uint8Array> = {};
  for (const screen of screens) {
    if (attemptStopping()) throw new Error("The worker stops: the export is drawn again");
    const png = await drawScreen(token, screen, 2);
    count(png.byteLength);
    files[`${baseOf(screen.path)}.png`] = png;
  }
  const only = Object.values(files);
  return only.length === 1 && only[0]
    ? { bytes: only[0], mediaType: "image/png" }
    : { bytes: zipOf(files), mediaType: "application/zip" };
}

/** A page's or a section's screens, one a page, in the page's order, each drawn at twice its size. */
async function exportPdf(grant: Grant, row: ExportRow, screens: readonly ScreenRow[]) {
  const board = await findBoard(grant, row.boardId);
  if (!board || screens.length === 0) return null;
  const token = tokenOf(grant, board);
  const count = gathering();
  const pages = new Map<string, Served>();
  const sheets: string[] = [];
  for (const [index, screen] of screens.entries()) {
    if (attemptStopping()) throw new Error("The worker stops: the export is drawn again");
    const png = await drawScreen(token, screen, 2);
    count(png.byteLength);
    pages.set(`__shot-${index}.png`, {
      status: 200,
      body: png,
      headers: { "Content-Type": "image/png" },
    });
    sheets.push(
      `@page p${index}{size:${screen.w}px ${screen.h}px;margin:0}.p${index}{page:p${index};width:${screen.w}px;height:${screen.h}px}`,
    );
  }
  const body = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}div{break-after:page;overflow:hidden}img{display:block;width:100%;height:100%}${sheets.join("")}</style></head><body>${screens
    .map((_, index) => `<div class="p${index}"><img src="__shot-${index}.png" alt=""></div>`)
    .join("")}</body></html>`;
  pages.set("__export.html", html(body));
  const first = screens[0] as ScreenRow;
  const pdf = await drawPdf({
    url: boardFileUrl(token, "__export.html"),
    serve: servingWith(pages),
    width: first.w,
    height: first.h,
    scale: 1,
  });
  return { bytes: pdf, mediaType: "application/pdf" };
}

/**
 * The board as the files it is, read without Boardy: under `screens/`, each screen with its parts
 * resolved, its parts, the project's assets, the fonts its screens link and the variables sheet, laid
 * out as its origin serves them so every relative address resolves; and an `index.html` listing the
 * pages and their screens.
 */
async function exportArchive(grant: Grant, row: ExportRow) {
  const board = await findBoard(grant, row.boardId);
  if (!board) return null;
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const [pages, screens, parts, variables] = await Promise.all([
    livePagesOf(grant, [board.id]),
    screensOfBoard(grant, board.id),
    partsOfBoard(grant, board.id),
    findVariables(grant, board.projectId),
  ]);
  const count = gathering();
  const files: Record<string, Uint8Array> = {};
  const partTexts = new Map<string, string>();
  const named = { assets: new Set<string>(), fonts: new Set<string>() };
  const note = (text: string) => {
    const beside = besideOf(text);
    for (const asset of beside.assets) named.assets.add(asset.slice("assets/".length));
    for (const font of beside.fonts) named.fonts.add(font);
  };
  for (const part of parts) {
    count(part.sizeBytes);
    const text = decode(await readFile(grant, "screens.file", part.fileKey));
    partTexts.set(part.path, text);
    note(text);
    files[`screens/${part.path}`] = strToU8(text);
  }
  for (const screen of screens) {
    if (attemptStopping()) throw new Error("The worker stops: the export is packed again");
    count(screen.sizeBytes);
    const text = decode(await readFile(grant, "screens.file", screen.fileKey));
    note(text);
    const page = strToU8(withoutIds(inState(resolveParts(text, partTexts))));
    // What its parts add, never more than a page's bounds.
    count(Math.max(0, page.byteLength - screen.sizeBytes));
    files[`screens/${screen.path}`] = page;
  }
  // The assets its screens and parts name alone: none of the project's other boards' reaches it.
  for (const asset of await assetsOfProject(grant, board.projectId, [...named.assets])) {
    count(asset.sizeBytes);
    files[`screens/assets/${asset.name}`] = await readFile(grant, "screens.asset", asset.fileKey);
  }
  const fonts = named.fonts;
  for (const font of fonts) {
    const slug =
      font
        .replace(/^fonts\//, "")
        .replace(/\.css$/, "")
        .split("/")[0] ?? "";
    for (const path of await familyFiles(slug)) {
      const file = await fontFile(path);
      if (!file) continue;
      count(file.bytes.byteLength);
      files[`screens/fonts/${path}`] = file.bytes;
    }
  }
  files["screens/variables.css"] = variables
    ? await readFile(grant, "screens.variables", variables.fileKey)
    : new Uint8Array();
  // The images placed on its pages, outside any screen: an archive is the board.
  const nodes = await shownNodesOf(
    grant,
    pages.map((page) => page.id),
  );
  const imageKeys = [
    ...new Set(
      nodes.flatMap((node) => (node.object?.kind === "image" ? [node.object.fileKey] : [])),
    ),
  ];
  const placed = new Map<string, string>();
  for (const file of await boardFilesByKey(grant, board.id, imageKeys)) {
    count(file.sizeBytes);
    const path = `assets/tableau/${file.id}.${IMAGE_EXTENSIONS[file.mediaType] ?? "png"}`;
    files[path] = await readFile(grant, "screens.board-file", file.fileKey);
    placed.set(file.fileKey, path);
  }
  files["index.html"] = strToU8(indexOf(board.name, pages, nodes, screens, placed));
  return { bytes: zipOf(files), mediaType: "application/zip" };
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Top to bottom, then left to right, as a page reads. */
const byPlace = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  a.y - b.y || a.x - b.x;

/**
 * The archive's `index.html`: each page, its zones and their sections nested as on the board, each
 * level's screens under it, then the images placed on the page.
 */
function indexOf(
  boardName: string,
  pages: readonly { id: string; name: string }[],
  nodes: readonly NodeRow[],
  screens: readonly ScreenRow[],
  placed: ReadonlyMap<string, string>,
): string {
  const link = (screen: ScreenRow) =>
    `<li><a href="screens/${encodeURI(screen.path)}">${escapeHtml(screen.title)}</a></li>`;
  const level = (pageId: string, parentId: string | null, depth: number): string => {
    const held = screens
      .filter((screen) => screen.pageId === pageId && screen.parentNodeId === parentId)
      .sort(byPlace);
    const containers = nodes
      .filter(
        (node) => node.pageId === pageId && node.kind !== "object" && node.parentId === parentId,
      )
      .sort(byPlace);
    const heading = `h${Math.min(6, depth)}`;
    return `${held.length ? `<ul>${held.map(link).join("")}</ul>` : ""}${containers
      .map(
        (node) =>
          `<section><${heading}>${escapeHtml(node.name)}</${heading}>${level(pageId, node.id, depth + 1)}</section>`,
      )
      .join("")}`;
  };
  const images = (pageId: string) => {
    const shown = nodes.flatMap((node) =>
      node.pageId === pageId && node.object?.kind === "image" && placed.has(node.object.fileKey)
        ? [placed.get(node.object.fileKey) as string]
        : [],
    );
    return shown.length
      ? `<h3>Images posées sur la page</h3><p>${shown.map((path) => `<img src="${path}" alt="">`).join("")}</p>`
      : "";
  };
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(boardName)}</title><style>body{font:15px/1.5 system-ui,sans-serif;margin:40px auto;max-width:720px;padding:0 20px;color:#1a1a1f}h1{font-size:24px}h2{font-size:19px;margin-top:40px}h3,h4,h5,h6{font-size:16px;margin:24px 0 4px}section{padding-left:16px}ul{padding-left:20px;margin:4px 0}img{max-width:200px;margin:8px 8px 0 0}</style></head><body><h1>${escapeHtml(boardName)}</h1>${pages
    .map((page) => `<h2>${escapeHtml(page.name)}</h2>${level(page.id, null, 3)}${images(page.id)}`)
    .join("")}</body></html>`;
}

/** What an export gathers at most, `SCREEN_LIMITS.exportBytes`; a test plants a smaller one. */
export const EXPORT_BOUND = { bytes: SCREEN_LIMITS.exportBytes };

/** An export past its bound: it fails, said too large, nothing retried. */
class ExportTooLarge extends Error {
  override name = "ExportTooLarge";
}

/** What an export asks, drawn or packed; `null` when nothing is left to make. */
function makeExport(
  grant: Grant,
  row: ExportRow,
): Promise<{ bytes: Uint8Array; mediaType: string } | null> {
  const request = row.request;
  if (request.kind === "png") return exportPng(grant, row, request.screens);
  if (request.kind === "archive") return exportArchive(grant, row);
  if ("page" in request) {
    return screensOfPages(grant, [request.page]).then((screens) =>
      exportPdf(grant, row, screens.slice(0, SCREEN_LIMITS.exportScreens)),
    );
  }
  return screensOfSection(grant, request.section).then((found) =>
    found ? exportPdf(grant, row, found.screens.slice(0, SCREEN_LIMITS.exportScreens)) : null,
  );
}

/** An export, drawn or packed, then kept 24 hours. A failed one says why. */
export async function exportBoard(grant: Grant, exportId: string): Promise<void> {
  const row = await findExport(grant, exportId);
  if (row?.status !== "pending") return;
  let made: { bytes: Uint8Array; mediaType: string } | null = null;
  let failure: ExportFailure = "error";
  try {
    made = await makeExport(grant, row);
  } catch (error) {
    if (!(error instanceof ExportTooLarge)) throw error;
    failure = "too_large";
  }
  const stored = made ? await storeFile(grant, "screens.export", made.bytes, made.mediaType) : null;
  await withTransaction(async (tx) => {
    await finishExport(
      grant,
      exportId,
      stored && made ? { fileKey: stored.key, mediaType: made.mediaType } : failure,
      SCREEN_LIMITS.exportHours,
      tx,
    );
    announce([{ grant, action: "export.changed", targetId: exportId, boards: null }]);
  });
}

/** An export whose job spent its retries: failed, so its maker is told, never left pending. */
export async function failExport(grant: Grant, exportId: string): Promise<void> {
  await withTransaction(async (tx) => {
    await finishExport(grant, exportId, "error", SCREEN_LIMITS.exportHours, tx);
    announce([{ grant, action: "export.changed", targetId: exportId, boards: null }]);
  });
}

const SWEEP_BATCH = 500;

/**
 * Exports past their 24 hours leave with their rows; the store's sweep then takes their files, which
 * no column names any more (Exports). Run hourly by `screens-exports-sweep`, and by
 * the daily cleanup.
 */
export async function sweepExpiredExports(): Promise<number> {
  return rowsRead(
    await drain({
      label: "screens.exports",
      consumes: true,
      page: () => deleteExpiredExports(SWEEP_BATCH),
      batchSize: SWEEP_BATCH,
    }),
  );
}
