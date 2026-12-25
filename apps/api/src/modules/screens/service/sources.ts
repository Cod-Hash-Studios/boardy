import type { DesignScope } from "@app/types/modules/design/inputs";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { eachOf } from "../../../common/each-of";
import { AppError, notFound } from "../../../common/errors";
import type { Grant } from "../../../db/tenant";
import type { Caller } from "../../auth";
import { type BoardRow, findPage, pageGone, requireBoard } from "../../boards";
import type { ObjectKey } from "../../storage";
import { shownBy } from "../html";
import { componentsIn } from "../parts";
import {
  findVariables,
  type PartRow,
  partsOfBoard,
  type ScreenRow,
  screensOfBoard,
  screensOfPages,
} from "../queries";
import { screensOfSection } from "../work-layouts";
import { READS, readFile } from "./common";

const sectionGone = () => notFound("No such section", "SECTION_NOT_FOUND");
export const tooLarge = (instead = "name a page, a section or screens") =>
  new AppError(
    `More than ${DESIGN_LIMITS.files} files or ${DESIGN_LIMITS.bytes / 1_000_000} MB are read at once: ${instead}`,
    "VALIDATION_ERROR",
  );

/** What to name instead of a scope too large: never the kind of place just named. */
function narrower({ screens, section, page }: DesignScope): string | undefined {
  if (screens) return "name fewer screens";
  if (section) return "name a section inside it, or screens";
  return page ? "name one section of this page" : undefined;
}

/** Whether some files are more than one read takes. */
export const passesOneRead = (rows: readonly { sizeBytes: number }[]) =>
  rows.length > DESIGN_LIMITS.files ||
  rows.reduce((sum, row) => sum + row.sizeBytes, 0) > DESIGN_LIMITS.bytes;

export interface SourceFile {
  text: string;
  sha256: string;
}

/** A board's files as `design` reads them. */
export interface Sources {
  board: BoardRow;
  /** The screens asked for and the parts they include, by path. */
  files: Map<string, SourceFile>;
  /** The screens among them, each with the parts it shows, those its components use included. */
  screens: { path: string; parts: string[]; w: number; h: number }[];
  /** The board's other screens that show one of these parts. */
  beyond: { path: string; parts: string[] }[];
  /** The project's sheet, `null` when it has none. */
  sheet: SourceFile | null;
}

async function screensAsked(
  grant: Grant,
  boardId: string,
  scope: DesignScope,
  all: readonly ScreenRow[],
): Promise<readonly ScreenRow[]> {
  if (scope.screens) {
    const named = new Set(scope.screens);
    const found = all.filter((row) => named.has(row.path));
    const [missing] = scope.screens.filter((path) => !found.some((row) => row.path === path));
    if (missing) throw notFound(`No such screen: ${missing}`, "SCREEN_NOT_FOUND");
    return found;
  }
  if (scope.section) {
    const held = await screensOfSection(grant, scope.section);
    const page = held ? await findPage(grant, held.section.pageId) : null;
    if (!held || !page || page.archivedAt || page.boardId !== boardId) throw sectionGone();
    return held.screens;
  }
  if (scope.page) {
    const page = await findPage(grant, scope.page);
    if (!page || page.archivedAt || page.boardId !== boardId) throw pageGone();
    return screensOfPages(grant, [page.id]);
  }
  return all;
}

/** The files of the screens asked for, read whole: bounded before the first is. */
export async function readSources(
  caller: Caller,
  boardId: string,
  scope: DesignScope,
): Promise<Sources> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  const all = await screensOfBoard(grant, boardId);
  const asked = await screensAsked(grant, boardId, scope, all);
  const [held, sheet] = await Promise.all([
    partsOfBoard(grant, boardId),
    findVariables(grant, board.projectId),
  ]);
  const shown = shownBy(held);
  const paths = new Set(shown(asked.flatMap((row) => row.parts)));
  const parts = held.filter((part) => paths.has(part.path));
  const rows = [...asked, ...parts];
  if (passesOneRead(rows)) throw tooLarge(narrower(scope));
  const names = new Set(asked.map((row) => row.path));
  return {
    board,
    files: await textsOf(grant, rows),
    screens: asked.map(({ path, parts, w, h }) => ({ path, parts: shown(parts), w, h })),
    beyond: all
      .filter((row) => !names.has(row.path))
      .map(({ path, parts }) => ({ path, parts: shown(parts) }))
      .filter((row) => row.parts.some((path) => paths.has(path))),
    sheet: await sheetText(grant, sheet),
  };
}

/** The files standing at some paths, and the parts they show: one gone is left out. */
export async function readPaths(
  caller: Caller,
  board: BoardRow,
  paths: ReadonlySet<string>,
  {
    /** Every part of the board too, while they are few (`DESIGN_LIMITS.knownParts`). */
    known = false,
  } = {},
): Promise<Omit<Sources, "board" | "beyond">> {
  const { grant } = caller;
  const screens = await screensOfBoard(grant, board.id, undefined, [...paths]);
  const [held, sheet] = await Promise.all([
    partsOfBoard(grant, board.id),
    findVariables(grant, board.projectId),
  ]);
  const shown = shownBy(held);
  const wanted = new Set(shown([...paths, ...screens.flatMap((row) => row.parts)]));
  const few =
    held.length <= DESIGN_LIMITS.knownParts &&
    held.reduce((sum, part) => sum + part.sizeBytes, 0) <= DESIGN_LIMITS.knownPartsBytes;
  const parts = known && few ? held : held.filter((part) => wanted.has(part.path));
  return {
    files: await textsOf(grant, [...screens, ...parts]),
    screens: screens.map(({ path, parts, w, h }) => ({ path, parts: shown(parts), w, h })),
    sheet: await sheetText(grant, sheet),
  };
}

/**
 * Some parts of a board, and those they use as their files say it (`used`): what a row says its
 * file loads may not be read yet, after a version was restored. One the board lacks is left out.
 */
export async function readParts(
  grant: Grant,
  boardId: string,
  paths: Iterable<string>,
  { used }: { used: boolean },
): Promise<Map<string, SourceFile>> {
  const held = new Map((await partsOfBoard(grant, boardId)).map((part) => [part.path, part]));
  const files = new Map<string, SourceFile>();
  const read: PartRow[] = [];
  let next = new Set(paths);
  while (next.size > 0) {
    const rows = [...next].flatMap((path) => held.get(path) ?? []);
    read.push(...rows);
    if (passesOneRead(read)) throw tooLarge("ask for fewer components");
    const found = await textsOf(grant, rows);
    for (const [path, file] of found) files.set(path, file);
    const more = used ? [...found.values()].flatMap(({ text }) => componentsIn(text)) : [];
    next = new Set(more.filter((path) => held.has(path) && !files.has(path)));
  }
  return files;
}

export const sheetText = async (
  grant: Grant,
  sheet: { fileKey: ObjectKey; fileSha256: string } | null,
): Promise<SourceFile | null> =>
  sheet && {
    text: decoded(await readFile(grant, "screens.variables", sheet.fileKey)),
    sha256: sheet.fileSha256,
  };

/** The project's sheet as it stands, `null` when it has none. */
export const sheetOf = async (grant: Grant, projectId: string): Promise<SourceFile | null> =>
  sheetText(grant, await findVariables(grant, projectId));

// A byte order mark stays: a file given back is the file it was.
const decoded = (bytes: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

export async function textsOf(
  grant: Grant,
  rows: readonly { path: string; fileKey: ObjectKey; fileSha256: string }[],
): Promise<Map<string, SourceFile>> {
  const files = await eachOf(rows, READS, async ({ path, fileKey, fileSha256 }) => {
    const text = decoded(await readFile(grant, "screens.file", fileKey));
    return [path, { text, sha256: fileSha256 }] as const;
  });
  return new Map(files);
}
