import type {
  ComponentChangedDTO,
  ComponentDetailDTO,
  ComponentsDTO,
  DeliveryChangesDTO,
  DeliveryDTO,
  DesignBroughtDTO,
  DesignChangeResultDTO,
  DesignCheckDTO,
  DesignCodeDTO,
  DesignLibraryDTO,
  DesignPreviewDTO,
  DesignSurveyDTO,
  DesignTakenDTO,
  DesignTokensDTO,
  DesignUndoneDTO,
  TokenFilesDTO,
  TokensChangedDTO,
  TokensImportedDTO,
} from "@app/types/modules/design/dto";
import type {
  ComponentChangeInput,
  DesignChangeInput,
  DesignCodeQuery,
  DesignKitInput,
  DesignScope,
  DesignTakeInput,
  TokensChangeInput,
  TokensImportInput,
} from "@app/types/modules/design/inputs";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { AppError, issueAt, notFound } from "../../common/errors";
import { boardAccessesOf } from "../access";
import { type Caller, reachOf } from "../auth";
import { liveBoardsOf, requireBoard } from "../boards";
import { liveProjectNames } from "../projects";
import {
  changeVariables,
  componentNamed,
  componentsIn,
  describedPart,
  faultsOf,
  fileChanged,
  imagesBeside,
  laidPage,
  mayEditProject,
  partPlaces,
  partsOfBoard,
  readComponents,
  textsOf as readFiles,
  readParts,
  readPaths,
  readSources,
  readUsedPart,
  requireProject,
  type SourceFile,
  screensOfBoard,
  sheetOf,
  shownBy,
  storeRewrites,
} from "../screens";
import { baselineOf, stateOf } from "../versions";
import { blocksOf } from "./blocks";
import { askedOf, bringingOf, lackingOf } from "./bring";
import { askedBy, planOf } from "./change";
import { heldBy } from "./check";
import { looksOf, redrawnIn } from "./components";
import { sinceDelivery } from "./delivery";
import { importOf } from "./import";
import { type KitScreen, kitOf, kitScreens } from "./kits";
import { linesChanged } from "./lines";
import {
  findChange,
  insertChange,
  keepOrigins,
  lastChange,
  markUndone,
  originsOf,
} from "./queries";
import { reactOf } from "./react";
import { type Edit, edited, isLink, throughNames, unedited } from "./rewrite";
import { surveyOf } from "./survey";
import { themeCss, tokensJson } from "./tailwind";
import { tokensEdits } from "./themes";
import { kindsOf, rootNames, sayingsOf, tokensOf } from "./tokens";
import { codeEdits, defaultEdits, hereEdits, stretchEdit, usesIn } from "./uses";

/** The file a change of tokens names. */
const SHEET = "variables.css";

const textsOf = (files: ReadonlyMap<string, SourceFile>) =>
  new Map([...files].map(([path, file]) => [path, file.text]));

/** What a board's screens write in full, and the tokens that would hold it (`docs/features/design/design-system.md`). */
export async function surveyDesign(
  caller: Caller,
  boardId: string,
  scope: DesignScope,
): Promise<DesignSurveyDTO> {
  const { board, files, beyond, sheet } = await readSources(caller, boardId, scope);
  const texts = textsOf(files);
  const last = await lastStanding(caller, board);
  return {
    files: [...files.keys()].sort(),
    beyond: beyond.map((row) => row.path).sort(),
    ...surveyOf(texts, tokensOf(sheet?.text ?? "")),
    blocks: blocksOf(texts, looksOf(texts)),
    last,
  };
}

/** The board's last change still standing; one of the project's sheet is told to who can undo it. */
async function lastStanding(
  caller: Caller,
  board: { id: string; projectId: string },
): Promise<DesignSurveyDTO["last"]> {
  const last = await lastChange(caller.grant, board.id);
  if (!last || (last.sheet && !(await mayEditProject(caller, board.projectId)))) return null;
  return { id: last.id, files: last.files, createdAt: last.createdAt.toISOString() };
}

/** The tokens the project's sheet gives the board's screens, each with what it is for (DSG-04). */
export async function readTokens(caller: Caller, boardId: string): Promise<DesignTokensDTO> {
  const { board } = await requireBoard(caller, boardId, "view");
  const { sheet } = await readPaths(caller, board, new Set());
  const tokens = tokensOf(sheet?.text ?? "");
  const kinds = kindsOf(tokens);
  return {
    themes: [...new Set(tokens.flatMap((token) => Object.keys(token.themes)))],
    tokens: tokens.map(({ name, value, themes }) => ({
      name,
      kind: kinds.get(name) ?? "other",
      value,
      themes,
    })),
    sha256: sheet?.sha256 ?? null,
    editable: await mayEditProject(caller, board.projectId),
  };
}

/** Tokens given other values under a theme, or a theme added, as one change of the sheet (DSG-19). */
export async function changeTokens(
  caller: Caller,
  boardId: string,
  input: TokensChangeInput,
): Promise<TokensChangedDTO> {
  const { board } = await requireBoard(caller, boardId, "edit");
  const sheet = await sheetOf(caller.grant, board.projectId);
  if (sheet?.sha256 !== input.sha256) throw fileChanged("variables sheet");
  const edits = tokensEdits(sheet.text, input);
  if (edits.length === 0) return { id: null, sha256: sheet.sha256 };
  return changeVariables(
    caller,
    board.projectId,
    { css: edited(sheet.text, edits), base: sheet.sha256 },
    async (sha256, tx) => {
      const files = [{ path: SHEET, before: sheet.sha256, after: sha256, edits }];
      return { id: await insertChange(caller.grant, { boardId, files }, tx), sha256 };
    },
  );
}

/**
 * Tokens of a file brought to the project's sheet (DSG-24): what it would add, change and leave,
 * told first; written only over the sheet that answer was read from, as one change to undo.
 */
export async function importTokens(
  caller: Caller,
  boardId: string,
  { sha256: shown, ...input }: TokensImportInput,
): Promise<TokensImportedDTO> {
  const { board } = await requireBoard(caller, boardId, "edit");
  await requireProject(caller, board.projectId, "edit");
  const sheet = await sheetOf(caller.grant, board.projectId);
  const base = sheet?.sha256 ?? null;
  if (shown !== undefined && shown !== base) throw fileChanged("variables sheet");
  const { css, added, changed, ignored, same } = importOf(sheet?.text ?? "", input);
  const told = {
    added: added.slice(0, DESIGN_LIMITS.importTold),
    changed: changed.slice(0, DESIGN_LIMITS.importTold),
    ignored: ignored.slice(0, DESIGN_LIMITS.importTold),
    counts: { added: added.length, changed: changed.length, ignored: ignored.length, same },
  };
  if (shown === undefined || css === undefined) return { id: null, sha256: base, ...told };
  return changeVariables(caller, board.projectId, { css, base }, async (sha256, tx) => {
    const edits = stretchEdit(sheet?.text ?? "", css);
    const files = [{ path: SHEET, before: base ?? "", after: sha256, edits }];
    return { id: await insertChange(caller.grant, { boardId, files }, tx), sha256, ...told };
  });
}

/**
 * A kit put on a board (DSG-21): the tokens the project lacks, the components and the screens the
 * board lacks, all of it or nothing. What stands under one of these paths stays, so a kit asked for
 * again gives what is missing alone.
 */
export async function startKit(
  caller: Caller,
  boardId: string,
  { kit, locale, pageId }: DesignKitInput,
): Promise<DesignBroughtDTO> {
  const { board } = await requireBoard(caller, boardId, "edit");
  const { css, parts } = kitOf(kit, locale);
  const paths = [...parts.keys(), ...kitScreens(kit, locale, true).map(({ path }) => path)];
  const now = await readPaths(caller, board, new Set(paths));
  const taken = bringingOf(now.sheet?.text ?? "", textsOf(now.files), {
    tokens: tokensOf(css),
    parts,
  });
  const sheet = taken.sheet ?? now.sheet?.text ?? "";
  const dark = sayingsOf(sheet).get("dark")?.worn.has(`[data-theme="dark"]`) ?? false;
  const screens = kitScreens(kit, locale, dark);
  const [held, lacking] = [true, false].map((one) =>
    screens.filter(({ path }) => now.files.has(path) === one),
  ) as [KitScreen[], KitScreen[]];
  const answer = {
    components: [...taken.parts.keys()].map(nameOf),
    tokens: taken.tokens,
    screens: lacking.map(({ path }) => path),
    kept: [...taken.kept, ...held.map(({ path }) => path)],
  };
  if (taken.sheet === undefined && taken.parts.size === 0 && lacking.length === 0) return answer;
  return storeRewrites(
    caller,
    { board, files: new Map(), sheet: now.sheet },
    new Map([...taken.parts, ...lacking.map(({ path, html }) => [path, html] as const)]),
    {
      sheet: taken.sheet,
      alone: false,
      placed: new Map(lacking.map(({ path, title, w, h }) => [path, { title, w, h, pageId }])),
    },
    async () => answer,
  );
}

const nameOf = (path: string) => path.slice("parts/".length, -".html".length);

/** The boards components may be taken from, and those taken whose original changed since (DSG-22). */
export async function readLibrary(caller: Caller, boardId: string): Promise<DesignLibraryDTO> {
  const { grant } = caller;
  await requireBoard(caller, boardId, "view");
  const projects = await liveProjectNames(grant);
  const projectIds = [...projects.keys()];
  const rows = await liveBoardsOf(grant, projectIds);
  const { boards } = await boardAccessesOf(grant, reachOf(caller), projectIds, rows);
  const seen = new Map(rows.filter((row) => boards.get(row.id)).map((row) => [row.id, row]));
  const [places, origins] = await Promise.all([
    partPlaces(grant, [...seen.keys()]),
    originsOf(grant, boardId),
  ]);
  const files = new Map<string, Map<string, string>>();
  for (const { boardId: id, path, fileSha256 } of places)
    if (componentNamed(path)) files.set(id, (files.get(id) ?? new Map()).set(path, fileSha256));
  const taken = new Map<string, Origin[]>();
  for (const one of origins) taken.set(one.path, [...(taken.get(one.path) ?? []), one]);
  return {
    boards: [...seen.values()]
      .filter(({ id }) => id !== boardId && files.has(id))
      .sort(
        (a, b) => b.lastChangedAt.getTime() - a.lastChangedAt.getTime() || a.id.localeCompare(b.id),
      )
      .slice(0, DESIGN_LIMITS.libraries)
      .map(({ id, name, projectId }) => ({
        id,
        name,
        project: projects.get(projectId) ?? "",
        components: files.get(id)?.size ?? 0,
      })),
    changed: [...taken].flatMap(([path, rows]) => {
      const here = files.get(boardId)?.get(path);
      const origin = here && originOf(rows, here);
      const source = origin && seen.get(origin.sourceBoardId);
      const there = source && files.get(source.id)?.get(path);
      if (!there || there === origin.sha256 || there === here) return [];
      const from = { id: source.id, name: source.name };
      return [{ name: nameOf(path), sha256: here, edited: here !== origin.sha256, from }];
    }),
  };
}

type Origin = Awaited<ReturnType<typeof originsOf>>[number];

/**
 * What a file standing under a path was taken as, of all its board took there, the last first: the
 * one it is byte for byte, else the one it was changed from, the last. One written over by a take
 * and put back since was changed from an earlier one, or is the board's own.
 */
const originOf = (taken: readonly Origin[], here: string): Origin | undefined =>
  taken.find((one) => one.sha256 === here) ??
  taken[taken.findIndex((one) => one.replacedSha256 === here) + 1];

/**
 * Components taken from another board the caller may look at (DSG-22), each as it stands there, with
 * those it uses, the tokens they name and their images: what this board and its project lack, all
 * of it or nothing. A file that stands is written over only as the caller saw it, by its name.
 */
export async function takeComponents(
  caller: Caller,
  boardId: string,
  { from, components }: DesignTakeInput,
): Promise<DesignTakenDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  const { board: source } = await requireBoard(caller, from, "view");
  if (source.id === board.id) {
    const message = "Components are taken from another board";
    throw new AppError(message, "VALIDATION_ERROR", {
      issues: [issueAt("body", ["from"], message)],
    });
  }
  const over = new Map(components.map((one) => [`parts/${one.name}.html`, one.over]));
  const theirs = await readParts(grant, source.id, over.keys(), { used: true });
  for (const path of over.keys()) if (!theirs.has(path)) throw componentGone();
  const own = await readParts(grant, board.id, theirs.keys(), { used: false });

  const taken = new Map<string, string>();
  const kept: string[] = [];
  const asked = new Set(over.keys());
  // Read to its end as it grows: what one uses is taken with it, and nothing for one that stays.
  for (const path of asked) {
    const their = theirs.get(path);
    const here = own.get(path);
    const seen = over.get(path);
    if (seen !== undefined && here?.sha256 !== seen) throw fileChanged(path);
    if (!their) continue;
    if (here?.sha256 !== their.sha256) {
      if (here && seen === undefined) {
        kept.push(path);
        continue;
      }
      taken.set(path, their.text);
    }
    for (const used of componentsIn(their.text)) asked.add(used);
  }
  const [their, now] = await Promise.all([
    sheetOf(grant, source.projectId),
    sheetOf(grant, board.projectId),
  ]);
  const css = now?.text ?? "";
  const offered = askedOf(taken.values(), tokensOf(their?.text ?? ""), rootNames(css));
  const { tokens, sheet, kept: ownValues } = lackingOf(css, offered);
  const values = offered
    .filter(({ name }) => tokens.includes(name))
    .flatMap(({ value, themes }) => [value, ...Object.values(themes)]);
  const images = await imagesBeside(grant, { from: source.projectId, to: board.projectId }, [
    ...taken.values(),
    ...values,
  ]);
  const replaced = [...taken.keys()].filter((path) => own.has(path));
  const answer = {
    components: [...taken.keys()]
      .filter((path) => !own.has(path))
      .map(nameOf)
      .sort(),
    replaced: replaced.map(nameOf).sort(),
    tokens,
    images: images.lacking.map(({ name }) => `assets/${name}`),
    kept: [...kept, ...ownValues, ...images.other],
  };
  if (taken.size === 0) return { id: null, ...answer };
  return storeRewrites(
    caller,
    { board, files: only(own, new Set(replaced)), sheet: now },
    taken,
    { sheet, images: images.lacking, alone: false },
    async (written, tx) => {
      const origins = written.map(({ path, sha256 }) => ({
        boardId,
        path,
        sourceBoardId: source.id,
        sha256,
        replacedSha256: own.get(path)?.sha256 ?? null,
      }));
      await keepOrigins(grant, origins, tx);
      const files = written.flatMap(({ path, sha256: after }) => {
        const was = own.get(path);
        const edits = was ? stretchEdit(was.text, taken.get(path) ?? "") : [];
        return was ? [{ path, before: was.sha256, after, edits }] : [];
      });
      const id = files.length > 0 ? await insertChange(grant, { boardId, files }, tx) : null;
      return { id, ...answer };
    },
  );
}

/** A screen as an effect is shown on it, before anything is written (DSG-20). */
export async function previewDesign(
  caller: Caller,
  boardId: string,
  path: string,
): Promise<DesignPreviewDTO> {
  const { board } = await requireBoard(caller, boardId, "view");
  const { files, screens } = await readPaths(caller, board, new Set([path]));
  const own = files.get(path);
  const screen = screens.find((row) => row.path === path);
  if (!own || !screen) throw notFound(`No such screen: ${path}`, "SCREEN_NOT_FOUND");
  const texts = new Map([...files].map(([name, { text }]) => [name, throughNames(text)]));
  const html = texts.get(path) ?? "";
  return {
    ...laidPage(caller.grant, board, { html, parts: texts, sha256: own.sha256 }),
    w: screen.w,
    h: screen.h,
  };
}

/** The tokens as files a repository keeps: the sheet itself, a Tailwind theme, data (DSG-14). */
export async function readTokenFiles(caller: Caller, boardId: string): Promise<TokenFilesDTO> {
  const { board } = await requireBoard(caller, boardId, "view");
  const { sheet } = await readPaths(caller, board, new Set());
  const css = sheet?.text ?? "";
  const tokens = tokensOf(css);
  return { css, tailwind: themeCss(css, tokens), json: tokensJson(tokens) };
}

/** A screen, a part or an element of one as React and Tailwind (DSG-14, DSG-15). */
export async function readCode(
  caller: Caller,
  boardId: string,
  { file: path, at }: DesignCodeQuery,
): Promise<DesignCodeDTO> {
  const { board } = await requireBoard(caller, boardId, "view");
  const { files, sheet } = await readPaths(caller, board, new Set([path]));
  const own = files.get(path);
  if (!own) {
    throw path.startsWith("parts/")
      ? componentGone()
      : notFound(`No such screen: ${path}`, "SCREEN_NOT_FOUND");
  }
  return reactOf({ path, html: own.text, at, css: sheet?.text ?? "", parts: textsOf(files) });
}

/** What changed since each of the board's screens was last delivered (DSG-18). */
export async function readDelivery(caller: Caller, boardId: string): Promise<DeliveryDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  const [baseline, rows, held, sheet] = await Promise.all([
    baselineOf(grant, boardId),
    screensOfBoard(grant, boardId),
    partsOfBoard(grant, boardId),
    sheetOf(grant, board.projectId),
  ]);
  const shown = shownBy(held);
  const screens = rows.map((row) => ({ ...row, parts: shown(row.parts) }));
  const parts = new Map(held.map((part) => [part.path, part.fileSha256]));
  const css = sheet?.text ?? "";
  // Read only for the tokens' sake: a sheet still the same touches nothing.
  const restyled = baseline?.deliveries.some((one) => one.sheet !== (sheet?.sha256 ?? null));
  const files = [...rows, ...held];
  const texts = !restyled
    ? new Map<string, string>()
    : files.length <= DESIGN_LIMITS.files &&
        files.reduce((sum, file) => sum + file.sizeBytes, 0) <= DESIGN_LIMITS.bytes
      ? textsOf(await readFiles(grant, files))
      : null;
  const own = new Map(screens.map((row) => [row.id, stateOf([row], parts, sheet?.sha256 ?? null)]));
  const since = sinceDelivery(baseline, { screens, parts, css }, texts);
  return {
    ...since,
    state: stateOf(screens, parts, sheet?.sha256 ?? null),
    screens: since.screens.map((screen) => ({ ...screen, own: own.get(screen.id) ?? "" })),
  };
}

/** A screen's code when last delivered against its code now, both in the tokens of now (DSG-18). */
export async function readDeliveryChanges(
  caller: Caller,
  boardId: string,
  path: string,
): Promise<DeliveryChangesDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  const [row] = await screensOfBoard(grant, boardId, undefined, [path]);
  const baseline = row ? await baselineOf(grant, boardId) : null;
  const delivery = baseline?.deliveries.find((one) =>
    one.screens.some((screen) => screen.id === row?.id),
  );
  const was = delivery?.screens.find((screen) => screen.id === row?.id);
  if (!row || !delivery || !was)
    throw notFound(`No such screen, or never delivered: ${path}`, "SCREEN_NOT_FOUND");
  const { files, sheet } = await readPaths(caller, board, new Set([path]));
  const before = await readFiles(
    grant,
    [{ ...was, path }, ...delivery.parts.filter((part) => was.parts.includes(part.path))].map(
      (file) => ({ path: file.path, fileKey: file.fileKey, fileSha256: file.sha256 }),
    ),
  );
  const codeIn = (texts: ReadonlyMap<string, SourceFile>) => {
    const { react, css } = reactOf({
      path,
      html: texts.get(path)?.text ?? "",
      css: sheet?.text ?? "",
      parts: textsOf(texts),
    });
    return css ? `${react}\n${css}` : react;
  };
  return { deliveredAt: delivery.at, changes: linesChanged(codeIn(before), codeIn(files)) };
}

/** The board's parts as its components, each with what it declares and where it shows (DSG-09). */
export async function listComponents(caller: Caller, boardId: string): Promise<ComponentsDTO> {
  const found = await readComponents(caller, boardId);
  const texts = new Map(found.map(({ path, text }) => [path, text]));
  return {
    components: found.map(({ path, text, url, screens }) => {
      const { spec, slots } = describedPart(text);
      return {
        path,
        name: nameOf(path),
        settings: Object.entries(spec?.settings ?? {}).map(([name, setting]) => ({
          name,
          values: setting.values,
          default: setting.default ?? null,
          once: setting.once,
        })),
        states: spec?.states ?? [],
        slots: slots.filter(Boolean),
        words: slots.includes(""),
        code: spec?.code ?? null,
        faults: faultsOf(path, text, texts),
        url,
        screens,
      };
    }),
  };
}

const componentGone = () => notFound("No such component", "PART_NOT_FOUND");

/** A component as its file writes it, and each place that uses it with what it is given (DSG-12). */
export async function readComponent(
  caller: Caller,
  boardId: string,
  name: string,
): Promise<ComponentDetailDTO> {
  const path = `parts/${name}.html`;
  const found = await readUsedPart(caller, boardId, path);
  const own = found?.files.get(path);
  if (!found || !own) throw componentGone();
  const { spec } = describedPart(own.text);
  const screens = new Map(found.screens.map((screen) => [screen.path, screen]));
  return {
    sha256: own.sha256,
    html: own.text,
    uses: [...found.files].flatMap(([file, { text, sha256 }]) => {
      const screen = screens.get(file);
      return usesIn(text, name, spec).map((use) => ({
        ...use,
        path: file,
        sha256,
        title: screen?.title ?? null,
        screenId: screen?.id ?? null,
        pageId: screen?.pageId ?? null,
      }));
    }),
  };
}

/**
 * What some of the board's files write in full though a token of the sheet holds it (DSG-05), and
 * what they ask of a component that is not there (DSG-07), or draw again of one that is (DSG-08).
 */
export async function checkDesign(
  caller: Caller,
  boardId: string,
  paths: readonly string[],
): Promise<DesignCheckDTO> {
  const { board } = await requireBoard(caller, boardId, "view");
  const { files, sheet } = await readPaths(caller, board, new Set(paths), { known: true });
  const tokens = tokensOf(sheet?.text ?? "");
  const texts = textsOf(files);
  const looks = looksOf(texts);
  return {
    files: [...new Set(paths)].flatMap((path) => {
      const text = texts.get(path) ?? "";
      const held = heldBy(text, tokens);
      const faults = faultsOf(path, text, texts);
      const redrawn = redrawnIn(path, text, looks);
      return held.length || faults.length || redrawn.length
        ? [{ path, held, faults, redrawn }]
        : [];
    }),
  };
}

const changeGone = () => notFound("No such change");
const undone = () => new AppError("This change was undone already", "CONFLICT");

const only = (files: ReadonlyMap<string, SourceFile>, paths: ReadonlySet<string>) =>
  new Map([...files].filter(([path]) => paths.has(path)));

/** Lines of a survey put in the board's files as one change, all of it or none (DSG-02). */
export async function changeDesign(
  caller: Caller,
  boardId: string,
  { lines, ...scope }: DesignChangeInput,
): Promise<DesignChangeResultDTO> {
  await requireBoard(caller, boardId, "edit");
  const sources = await readSources(caller, boardId, scope);
  const { files, tokens, skipped, sheet } = planOf(sources, lines);
  const answer = { tokens, files: [...files.keys()].sort(), skipped };
  if (files.size === 0) return { id: null, ...answer };
  // What the change was judged on: the files it rewrites, the screens showing them and their parts.
  const judged = new Set(
    sources.screens
      .filter((row) => files.has(row.path) || row.parts.some((path) => files.has(path)))
      .flatMap((row) => [row.path, ...row.parts]),
  );
  const rewrites = new Map(
    [...files].map(([path, edits]) => [path, edited(sources.files.get(path)?.text ?? "", edits)]),
  );
  const id = await storeRewrites(
    caller,
    { ...sources, files: only(sources.files, judged) },
    rewrites,
    { sheet, alone: true },
    (written, tx) =>
      insertChange(
        caller.grant,
        {
          boardId,
          files: written.map(({ path, sha256 }) => ({
            path,
            before: sources.files.get(path)?.sha256 ?? "",
            after: sha256,
            edits: files.get(path) ?? [],
          })),
        },
        tx,
      ),
  );
  return { id, ...answer };
}

/**
 * A component changed (DSG-12): one use alone, in the file that holds it, or its own file, which
 * every screen showing it follows. Read against the file the caller saw, kept as a change to undo.
 */
export async function changeComponent(
  caller: Caller,
  boardId: string,
  name: string,
  input: ComponentChangeInput,
): Promise<ComponentChangedDTO> {
  const { board } = await requireBoard(caller, boardId, "edit");
  const own = `parts/${name}.html`;
  const path = input.where === "here" ? input.path : own;
  const now = await readPaths(caller, board, new Set([own, path]));
  const component = now.files.get(own);
  if (!component) throw componentGone();
  const file = now.files.get(path);
  if (file?.sha256 !== input.sha256) throw fileChanged(path);
  const edits = componentEdits(file.text, name, component.text, input);
  if (edits.length === 0) return { id: null, files: [], sha256: file.sha256 };
  return storeRewrites(
    caller,
    { board, files: only(now.files, new Set([path])), sheet: now.sheet },
    new Map([[path, edited(file.text, edits)]]),
    { alone: false },
    async (written, tx) => {
      const after = written[0]?.sha256 ?? "";
      const files = [{ path, before: file.sha256, after, edits }];
      const id = await insertChange(caller.grant, { boardId, files }, tx);
      return { id, files: [path], sha256: after };
    },
  );
}

function componentEdits(
  text: string,
  name: string,
  component: string,
  input: ComponentChangeInput,
): Edit[] {
  if (input.where === "here") return hereEdits(text, name, describedPart(component).spec, input);
  if (input.where === "everywhere") return defaultEdits(text, input.settings);
  if (input.where === "code") return codeEdits(text, input.code);
  return stretchEdit(text, input.html);
}

/**
 * A change taken back (DSG-03): each file still as it left it is the one it found, byte for byte; one
 * written again since keeps what was written. The tokens stay in the sheet, where a file may have
 * named them since; so does a screen's link to it while something it shows asks for one.
 */
export async function undoDesign(caller: Caller, id: string): Promise<DesignUndoneDTO> {
  const change = await findChange(caller.grant, id);
  if (!change) throw changeGone();
  const { board } = await requireBoard(caller, change.boardId, "edit", changeGone);
  if (change.undoneAt) throw undone();
  const now = await readPaths(caller, board, new Set(change.files.map((file) => file.path)));
  const sheet = change.files.find((file) => file.path === SHEET);
  if (sheet && now.sheet?.sha256 === sheet.after) {
    const css = unedited(now.sheet.text, sheet.edits);
    await changeVariables(caller, board.projectId, { css, base: sheet.after }, async (_, tx) => {
      if (!(await markUndone(caller.grant, id, tx))) throw undone();
    });
    return { files: [SHEET], kept: [] };
  }
  const names = new Set(tokensOf(now.sheet?.text ?? "").map((token) => token.name));
  const back = new Map(
    change.files.flatMap(({ path, after, edits }) => {
      const file = now.files.get(path);
      return file?.sha256 === after ? [[path, unedited(file.text, edits)] as const] : [];
    }),
  );
  // Read once a file, however many screens show it.
  const asking = new Map<string, boolean>();
  const asks = (path: string) => {
    const held = asking.get(path);
    if (held !== undefined) return held;
    const text = back.get(path) ?? now.files.get(path)?.text ?? "";
    const said = [...askedBy(text)].some((name) => names.has(name));
    asking.set(path, said);
    return said;
  };
  for (const { path, parts } of now.screens) {
    const edits = change.files.find((file) => file.path === path)?.edits ?? [];
    if (back.has(path) && edits.some(isLink) && [path, ...parts].some(asks))
      back.set(path, unedited(now.files.get(path)?.text ?? "", edits, isLink));
  }
  await storeRewrites(caller, { board, ...now }, back, { alone: false }, async (_, tx) => {
    if (!(await markUndone(caller.grant, id, tx))) throw undone();
  });
  const kept = change.files.map((file) => file.path).filter((path) => !back.has(path));
  return { files: [...back.keys()].sort(), kept: kept.sort() };
}
