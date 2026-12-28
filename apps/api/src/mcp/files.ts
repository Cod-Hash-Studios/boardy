import type { PageDTO } from "@app/types/modules/boards/dto";
import type { ProjectRulesDTO } from "@app/types/modules/projects/dto";
import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import type {
  BoardOutlineDTO,
  BoundsDTO,
  FileLinesDTO,
  ImageDTO,
  PartDTO,
  ScreenDTO,
  ScreenFileDTO,
  VariablesDTO,
} from "@app/types/modules/screens/dto";
import { IMAGE_SIZES, type ImageSize } from "@app/types/modules/screens/enums";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { SECOND } from "@app/utils/time";
import { z } from "zod";
import { clipped } from "../common/clipped";
import { eachOf } from "../common/each-of";
import { checked, codeChanged, codeOf } from "./design";
import { Names } from "./names";
import { counted, faulted, oneLine, quoted, some, unbroken } from "./said";
import {
  type Api,
  board,
  boardAt,
  type Content,
  enc,
  FULL,
  nameOrId,
  round,
  ToolRefusal,
  text,
  tool,
} from "./tool";

/** The tools on a board's files: read, written, retouched, searched and looked at. */

const filePath = z
  .string()
  .min(1)
  .max(200)
  .describe('"home.html" (a screen), "parts/nav.html" (a part), "variables.css" or "rules.md".');

type Target =
  | { kind: "screen"; path: string }
  | { kind: "part"; name: string }
  | { kind: "sheet" }
  | { kind: "rules" };

function targetOf(path: string): Target {
  if (path === "variables.css") return { kind: "sheet" };
  if (path === "rules.md") return { kind: "rules" };
  if (path.startsWith("parts/")) return { kind: "part", name: path.slice("parts/".length) };
  if (path.includes("/")) {
    throw new ToolRefusal(
      `"${path}" is no file of a board: a screen is "<name>.html", a part "parts/<name>.html", the variables sheet "variables.css", the design rules "rules.md".`,
    );
  }
  return { kind: "screen", path };
}

async function addressOf(api: Api, boardId: string, target: Target): Promise<string> {
  if (target.kind === "part") return `${boardAt(boardId)}/parts/${enc(target.name)}`;
  if (target.kind === "screen") return `${boardAt(boardId)}/screens/${enc(target.path)}`;
  const { projectId } = await api.get<BoardOutlineDTO>(`${boardAt(boardId)}/outline`);
  return `/api/v1/projects/${projectId}/${target.kind === "rules" ? "rules" : "variables"}`;
}

/** A file's text and its SHA-256, `null` for a variables sheet not written yet. */
async function readTarget(api: Api, boardId: string, path: string, previous = false) {
  const target = targetOf(path);
  const file = await api.get<ScreenFileDTO | VariablesDTO | ProjectRulesDTO>(
    `${await addressOf(api, boardId, target)}${previous ? "?previous=true" : ""}`,
  );
  const content = "css" in file ? file.css : "text" in file ? file.text : file.html;
  return { content, sha256: file.sha256 };
}

/** What a write changed on the board: the screen itself, or the screens a part shows in. */
interface Written {
  screen: ScreenDTO | null;
  shown: readonly string[];
}

async function writeTarget(
  api: Api,
  boardId: string,
  path: string,
  content: string,
  /** `base`: the file's SHA-256 as it was read, for a write that must overwrite nothing since. */
  options: Record<string, unknown> & { base?: string } = {},
): Promise<Written> {
  const target = targetOf(path);
  const address = await addressOf(api, boardId, target);
  if (target.kind === "sheet") {
    await api.send("PUT", address, { css: content, base: options.base });
    return { screen: null, shown: [] };
  }
  if (target.kind === "rules") {
    await api.send("PUT", address, { text: content, base: options.base });
    return { screen: null, shown: [] };
  }
  if (target.kind === "part") {
    const part = await api.send<PartDTO>("PUT", address, { html: content, base: options.base });
    return { screen: null, shown: part.usedBy };
  }
  const screen = await api.send<ScreenDTO>("PUT", address, { html: content, ...options });
  return { screen, shown: [screen.path] };
}

/** Whether a file was written by another between its reading and its write. */
const stale = (error: unknown) =>
  error instanceof ToolRefusal && error.refused.code === "REVISION_CHANGED";

/** A board of hundreds of screens is read without a burst of its own. */
const FILES_AT_ONCE = 4;

/** The lines of a board's screens and parts that hold one of `texts`, found in one read of them all. */
const linesOf = (api: Api, boardId: string, texts: readonly string[]) =>
  api.get<FileLinesDTO>(
    `${boardAt(boardId)}/lines?${new URLSearchParams({ q: texts.join("\n") })}`,
  );

/** The longest line of a text, as `linesOf` takes one: a file that holds the text holds it. */
const longestLine = (value: string) =>
  value
    .split(/[\r\n]+/)
    .reduce((most, line) => (line.length > most.length ? line : most), "")
    .slice(0, 200)
    .replace(/[\uD800-\uDBFF]$/, "");

/** The files that may hold one of `texts`: every screen and part when one is only line breaks. */
async function filesHolding(api: Api, boardId: string, texts: readonly string[]) {
  const lines = texts.map(longestLine);
  if (!lines.includes("")) return (await linesOf(api, boardId, lines)).paths;
  const outline = await api.get<BoardOutlineDTO>(`${boardAt(boardId)}/outline`);
  return [...outline.screens.map((screen) => screen.path), ...outline.parts.map((p) => p.path)];
}

/** Refusals that hold for the whole call: the files after one are not tried. */
const STOPS: ReadonlySet<string | undefined> = new Set([
  "FORBIDDEN",
  "UNAUTHORIZED",
  "BOARD_NOT_FOUND",
  "PROJECT_NOT_FOUND",
  "RATE_LIMITED",
  "ORGANIZATION_BOUNDS_REACHED",
  "SERVICE_UNAVAILABLE",
]);

/** Past it, a call starts on no other file: what it did would be lost with an answer cut at 30 s. */
const FILES_WITHIN = 20 * SECOND;

/** The files a call could not write, by what refused them: one file's refusal never stops the others. */
class Refusals {
  readonly #by = new Map<string, string[]>();
  readonly #untried: string[] = [];
  readonly #late: string[] = [];
  readonly #since: number;
  #stopped = false;

  constructor(since: number) {
    this.#since = since;
  }

  /** Runs one file's work, its refusal noted; none once a refusal held for the whole call, or late. */
  async keep(path: string, work: () => Promise<void>): Promise<void> {
    if (!this.#stopped && performance.now() - this.#since > FILES_WITHIN) {
      this.#late.push(path);
      return;
    }
    if (this.#stopped) {
      this.#untried.push(path);
      return;
    }
    try {
      await work();
    } catch (error) {
      if (!(error instanceof ToolRefusal)) throw error;
      this.#by.set(error.message, [...(this.#by.get(error.message) ?? []), path]);
      if (STOPS.has(error.refused.code)) this.#stopped = true;
    }
  }

  get lines(): string[] {
    return [
      ...[...this.#by].map(([message, paths]) => `Not written: ${some(paths, 20)}: ${message}`),
      ...(this.#untried.length ? [`Not tried: ${some(this.#untried, 20)}.`] : []),
      ...(this.#late.length
        ? [`Not reached in ${FILES_WITHIN / SECOND} seconds, call again: ${some(this.#late, 20)}.`]
        : []),
    ];
  }
}

const IMAGES_SHOWN = 4;
/** Past it, a call answers without its images: held for them it would outlast the 30 s an answer has. */
const LOOKS_WITHIN = 6 * SECOND;

const lookToo = z
  .boolean()
  .optional()
  .describe("Whether the images come too: without, when 1 or 2 screens change. 4 at most.");

type Picture = { image: Content | null; notes: string[]; hopeless?: boolean };

const WHY = {
  timeout: "its page never finished loading",
  error: "the browser failed on it",
};
/** Every attempt failed: no wait brings the image, only another write. */
const cannot = (reason: keyof typeof WHY) =>
  `It cannot be drawn: ${WHY[reason]}. What you wrote is saved; simplify its scripts and what it loads, then write it again.`;

/** An image once drawn, held by its route until then, so one call answers: asking again costs a whole turn. */
async function pictureAt(api: Api, address: string): Promise<Picture> {
  const image = await api.get<ImageDTO>(`${address}embed=true&wait=true`);
  const owed = image.owed.join(", ");
  if (image.failure) return { image: null, notes: [cannot(image.failure)], hopeless: true };
  const failed = image.failed.length
    ? [`Cannot be drawn until written again: ${image.failed.join(", ")}`]
    : [];
  if (image.status !== "ready" || !image.data) {
    return {
      image: null,
      notes: [
        `Not drawn after 20 seconds${owed ? `, still owed: ${owed}` : ""}: the board is busy. What you wrote is saved. Go on with your work and look once more in a minute.`,
        ...failed,
      ],
    };
  }
  return {
    // As the board stores it: a lossless WebP for a screen, a PNG for a section.
    image: { type: "image", data: image.data, mimeType: image.mediaType ?? "image/png" },
    notes: [
      ...(image.warnings.length
        ? [`Not drawn whole: ${unbroken(JSON.stringify(image.warnings))}`]
        : []),
      ...(image.faults.length ? [`Does not hold in it: ${faulted(image.faults)}`] : []),
      ...(owed ? [`Shown as they were before their last write, still being drawn: ${owed}`] : []),
      ...failed,
    ],
  };
}

const screenImageAt = (boardId: string, path: string, size: string) =>
  `${boardAt(boardId)}/screens/${enc(path)}/image?size=${size}&`;

/** The screens a write changed, looked at in the same call, when they are few or when it is asked. */
async function lookAt(
  api: Api,
  boardId: string,
  paths: readonly string[],
  asked: boolean | undefined,
  since: number,
): Promise<{ drawn: Set<string>; notes: string[]; images: Content[] }> {
  const drawn = new Set<string>();
  const notes: string[] = [];
  const images: Content[] = [];
  if (paths.length === 0 || !(asked ?? paths.length <= 2)) return { drawn, notes, images };
  if (performance.now() - since > LOOKS_WITHIN) {
    return { drawn, notes: ["The writes took long: call look to see them."], images };
  }
  const shown = paths.slice(0, IMAGES_SHOWN);
  const seen = await Promise.all(
    shown.map((path) =>
      pictureAt(api, screenImageAt(boardId, path, "small")).catch((error: unknown): Picture => {
        // The file is written: an image refused is a note, never the write's own refusal.
        if (error instanceof ToolRefusal) return { image: null, notes: [error.message] };
        throw error;
      }),
    ),
  );
  const late: string[] = [];
  for (const [index, { image, notes: said, hopeless }] of seen.entries()) {
    const path = shown[index] ?? "";
    if (!image) {
      if (hopeless) notes.push(...said.map((note) => `${path}: ${note}`));
      else late.push(path);
      continue;
    }
    drawn.add(path);
    images.push(image);
    notes.push(...said.map((note) => `${path}: ${note}`));
  }
  if (late.length) {
    notes.push(
      `No image yet of ${late.join(", ")}: the board is busy. Look once more in a minute.`,
    );
  }
  if (images.length > 1) notes.push(`Images, in order: ${[...drawn].join(", ")}.`);
  if (paths.length > shown.length)
    notes.push(
      `Not shown, ${IMAGES_SHOWN} images a call: ${paths.slice(IMAGES_SHOWN).join(", ")}.`,
    );
  return { drawn, notes, images };
}

/** The screens drawn, as their page holds them now: a drawing measures its screen's height. */
async function measured(api: Api, screens: readonly ScreenDTO[]) {
  const pages = await Promise.all(
    [...new Set(screens.map((screen) => screen.pageId))].map((id) =>
      api.get<PageDTO>(`/api/v1/pages/${id}`),
    ),
  );
  return new Map(pages.flatMap((page) => page.screens.map((screen) => [screen.id, screen])));
}

/** How far a content passes the height asked, in the words a write and a move say it with. */
const overflow = (h: number, floor: number) =>
  round(h) > round(floor) ? `overflows: ${round(h)} px for ${round(floor)} asked` : "";

/** A screen's height once drawn for the height it was given, or that its drawing is still owed. */
export async function heightOnceDrawn(api: Api, boardId: string, screen: ScreenDTO) {
  const { image, notes } = await pictureAt(api, screenImageAt(boardId, screen.path, "small")).catch(
    (error: unknown): Picture => {
      // The height is written: an image refused is a note, never the move's own refusal.
      if (error instanceof ToolRefusal) return { image: null, notes: [error.message] };
      throw error;
    },
  );
  if (!image) return notes.join(" ");
  const place = (await measured(api, [screen])).get(screen.id);
  return place
    ? `${round(place.w)}×${round(place.h)} ${overflow(place.h, place.frameH)}`.trim()
    : "";
}

const read = tool({
  name: "read",
  title: "Read a file",
  description:
    "A screen, a part, variables.css or rules.md, whole; a part's or the sheet's `base` follows, for write. `previous`: variables.css before its last writer. As React: guide \"code\".",
  needs: "read",
  input: z.object({
    board,
    path: filePath,
    previous: z.boolean().optional(),
    as: z.enum(["react", "tailwind", "json"]).optional(),
    element: z.number().int().nonnegative().optional(),
  }),
  rare: ["as", "element"],
  run: async ({ board: boardId, path, previous, as, element }, api) => {
    const { kind } = targetOf(path);
    if (as || element !== undefined) {
      const drawn = kind === "screen" || kind === "part";
      if (previous && kind === "screen" && as === "react" && element === undefined)
        return [text(await codeChanged(api, boardId, path))];
      if (previous || drawn !== (as === "react") || (element !== undefined && !drawn))
        throw new ToolRefusal(
          '`as` is "react" for a screen or a part, `element` one of its places; "tailwind" or "json" for variables.css; `previous` with "react" is a whole screen\'s.',
        );
      return [text(await codeOf(api, boardId, path, as, element))];
    }
    if (previous && kind !== "sheet")
      throw new ToolRefusal(
        "`previous` is variables.css's alone: a board's versions keep the rest.",
      );
    const { content: whole, sha256 } = await readTarget(api, boardId, path, previous);
    if (previous && !sha256) return [text("Nobody else's variables.css was written over.")];
    const written = kind === "part" || kind === "sheet";
    // The older sheet's own hash is no base: a write is judged against the one there now.
    return [text(whole), ...(written && sha256 && !previous ? [text(`base: ${sha256}`)] : [])];
  },
});

const content = z.string().min(1).describe("Whole: a complete HTML document for a screen.");
const newScreen = {
  title: z.string().min(1).max(120).optional(),
  page: nameOrId.optional().describe("By name or id."),
  section: nameOrId.optional().describe("By name or id."),
  x: z.number().optional(),
  y: z.number().optional(),
  w: z.number().optional().describe("390 for a phone."),
  h: z.number().optional().describe("Its least: its content grows it."),
};
/** `read`'s: a part or the sheet someone else wrote last is refused without, its refusal saying so. */
const base = z.string().optional();
/** The fields of one file, said once by the tool's own: in a list of files they mean the same. */
const oneFile = z.object({
  path: z.string().min(1).max(200),
  content: z.string().min(1),
  base,
  title: newScreen.title,
  page: nameOrId.optional(),
  section: nameOrId.optional(),
  x: newScreen.x,
  y: newScreen.y,
  w: z.number().optional(),
  h: z.number().optional(),
});
type OneFile = z.infer<typeof oneFile>;

/** The variables, then the parts, then the screens: each screen is drawn once, with what it loads. */
const RANK = { rules: 0, sheet: 0, part: 1, screen: 2 };

/**
 * Several new screens the organization has no room for are refused before the first is written: a
 * flow half sent is worth less to its person than none, and the agent says so once.
 */
async function assertRoomForAll(api: Api, boardId: string, screens: readonly string[]) {
  if (screens.length < 2) return;
  const bounds = await api.get<BoundsDTO>(`${boardAt(boardId)}/room`);
  const room = Math.max(0, bounds.limitScreens - bounds.screens);
  if (bounds.unbounded || screens.length <= room) return;
  const outline = await api.get<BoardOutlineDTO>(`${boardAt(boardId)}/outline`);
  const held = new Set(outline.screens.map(({ path }) => path));
  const added = screens.filter((path) => !held.has(path)).length;
  if (added <= room) return;
  throw new ToolRefusal(
    [
      `Nothing was written: this call adds ${counted(added, "screen")} and the organization has room for ${room}, ${bounds.screens} of its ${bounds.limitScreens} being taken.`,
      bounds.phone ? `For more room, call ${bounds.phone}.` : "",
      room === 0
        ? FULL
        : "Tell your person now, in their language, with these figures and the number to call when one is given, and ask which screens to send first.",
    ]
      .filter(Boolean)
      .join(" "),
    { code: "ORGANIZATION_BOUNDS_REACHED" },
  );
}

const write = tool({
  name: "write",
  title: "Write files",
  description:
    "Writes screens, parts or the variables sheet whole, one (`path`, `content`) or several (`files`); the answer shows the screens when they are one or two: no look is needed after. `title`, `page`, `section`, `x`, `y`, `w`, `h` are a new screen's; beside `files`, `page`, `section`, `w` and `h` hold for each. It lands on the board's first page unless `page` says another, in `section` or the one its place falls in. With `x` and `y` it stands exactly there; with none it is placed and the page makes room. A screen already there keeps its place: move it with arrange. A file on disk goes with upload instead, never retyped. Call guide before a first screen.",
  needs: "write_screens",
  input: z
    .object({
      board,
      path: filePath.optional(),
      content: content.optional(),
      base,
      ...newScreen,
      files: z.array(oneFile).min(1).max(20).optional(),
      look: lookToo,
    })
    .refine(
      (input) =>
        input.files
          ? input.path === undefined && input.content === undefined && input.base === undefined
          : input.path !== undefined && input.content !== undefined,
      { message: "Give `path` and `content`, or `files`, each with its own `base`" },
    ),
  run: async ({ board: boardId, files, look: asked, ...one }, api) => {
    const since = performance.now();
    const { page, section, w, h } = one;
    const given: readonly OneFile[] = files?.map((file) => ({ page, section, w, h, ...file })) ?? [
      one as OneFile,
    ];
    const twice = given.find((file, index) => given.findIndex((f) => f.path === file.path) < index);
    if (twice) throw new ToolRefusal(`${twice.path} is given twice: give each file once.`);
    const refusals = new Refusals(since);
    const names = new Names(api, boardId);
    const pageOf = new Map<OneFile, string>();
    const written: { file: OneFile; screen: ScreenDTO | null }[] = [];
    const shown = new Set<string>();
    // Read before anything is written: a path that is no file's is refused with its own file alone.
    const ranked: { file: OneFile; rank: number }[] = [];
    for (const file of given) {
      await refusals.keep(file.path, async () => {
        ranked.push({ file, rank: RANK[targetOf(file.path).kind] });
      });
    }
    await assertRoomForAll(
      api,
      boardId,
      ranked.filter(({ rank }) => rank === RANK.screen).map(({ file }) => file.path),
    );
    // One after the other: screens placed for the agent line up in the order it gave.
    for (const { file } of ranked.sort((a, b) => a.rank - b.rank)) {
      await refusals.keep(file.path, async () => {
        const { path, content: whole, page: onPage, section: inside, ...place } = file;
        const asked = onPage === undefined ? undefined : await names.page(onPage);
        const holder = inside === undefined ? undefined : await names.section(inside, asked);
        if (asked) pageOf.set(file, asked);
        const send = () =>
          writeTarget(api, boardId, path, whole, {
            ...place,
            pageId: asked ?? holder?.page,
            parentId: holder?.id,
          });
        // Written whole, it was read against nothing: a remark pinned meanwhile is kept, once.
        const done = await send().catch((error: unknown) => {
          if (stale(error)) return send();
          throw error;
        });
        written.push({ file, screen: done.screen });
        for (const screen of done.shown) shown.add(screen);
      });
    }
    if (written.length === 0) throw new ToolRefusal(refusals.lines.join("\n"));
    const [seen, held] = await Promise.all([
      lookAt(api, boardId, [...shown], asked, since),
      checked(
        api,
        boardId,
        written.map(({ file }) => file.path),
      ),
    ]);
    const drawn = written.flatMap(({ screen }) =>
      screen && seen.drawn.has(screen.path) ? [screen] : [],
    );
    const now = await measured(api, drawn);
    const lines = written.map(({ file, screen }) => {
      if (!screen) return file.path;
      const held = now.get(screen.id);
      const place = held ?? screen;
      const floor = held?.frameH ?? 0;
      // A height nobody asked for is a floor of ours: a long page past it is no defect.
      const wanted = file.h !== undefined || floor !== SCREEN_LIMITS.defaultH;
      // A screen that existed keeps its page, its section and its place: said, never silent.
      const moved =
        (file.x !== undefined && round(file.x) !== round(screen.x)) ||
        (file.y !== undefined && round(file.y) !== round(screen.y)) ||
        (pageOf.has(file) && pageOf.get(file) !== screen.pageId);
      return [
        `${screen.path} ${round(place.w)}×${round(place.h)} at ${round(place.x)},${round(place.y)}`,
        held && wanted ? overflow(held.h, floor) : "",
        moved ? "it existed: its content is replaced and its place kept, move it with arrange" : "",
        screen.missingParts.length
          ? `missing parts: ${some(screen.missingParts.map(quoted), 20)}`
          : "",
        screen.warnings.length ? `warnings: ${oneLine(screen.warnings.join(" "))}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    });
    return [
      text(
        [
          ...refusals.lines,
          lines.length === 1 ? `Written: ${lines[0]}` : `Written:\n  ${lines.join("\n  ")}`,
          ...held,
          ...seen.notes,
        ].join("\n"),
      ),
      ...seen.images,
    ];
  },
});

const find = z.string().min(1).max(10_000);
const by = z.string().max(10_000);
const paths = z.array(filePath).max(500).optional().describe("Every screen and part without.");

const replace = tool({
  name: "replace",
  title: "Replace texts across files",
  description:
    "Replaces every exact occurrence of `find` by `with` in the files named by `paths`, or in every screen and part of the board; several at once in `edits`, each applied after the one before. Plain text, case-sensitive. Says how many each file held, and shows the screens changed when they are one or two. A file someone else is changing is left as it is and named.",
  needs: "write_screens",
  input: z
    .object({
      board,
      find: find.optional(),
      with: by.optional(),
      paths,
      edits: z
        .array(z.object({ find, with: by, paths: z.array(oneFile.shape.path).max(500).optional() }))
        .min(1)
        .max(50)
        .optional(),
      look: lookToo,
    })
    .refine(
      (input) =>
        input.edits
          ? input.find === undefined && input.with === undefined && input.paths === undefined
          : input.find !== undefined && input.with !== undefined,
      { message: "Give `find` and `with`, or `edits`" },
    ),
  run: async (input, api) => {
    const since = performance.now();
    const edits = input.edits ?? [
      { find: input.find ?? "", with: input.with ?? "", paths: input.paths },
    ];
    const anywhere = edits.filter((edit) => !edit.paths?.length).map((edit) => edit.find);
    // The files named too: an edit may retouch there what the one before it wrote.
    const whole = anywhere.length
      ? [
          ...(await filesHolding(api, input.board, anywhere)),
          ...edits.flatMap((edit) => edit.paths ?? []),
        ]
      : [];
    const named = edits.map((edit) => new Set(edit.paths?.length ? edit.paths : whole));
    const met = new Set<number>();
    const changed: string[] = [];
    const rewritten: string[] = [];
    const shown = new Set<string>();
    const refusals = new Refusals(since);

    /** One file's edits on what it holds now, one write for all; `null` when it holds none. */
    const retouch = async (path: string) => {
      const { content: before, sha256 } = await readTarget(api, input.board, path);
      let after = before;
      const hits = new Map<number, number>();
      for (const [index, edit] of edits.entries()) {
        if (!named[index]?.has(path)) continue;
        const pieces = after.split(edit.find);
        if (pieces.length === 1) continue;
        hits.set(index, pieces.length - 1);
        after = pieces.join(edit.with);
      }
      if (hits.size === 0 || sha256 === null) return null;
      const { shown: on } = await writeTarget(api, input.board, path, after, { base: sha256 });
      return { hits, on };
    };

    await eachOf([...new Set(named.flatMap((one) => [...one]))], FILES_AT_ONCE, (path) =>
      refusals.keep(path, async () => {
        // Written by another since it was read: read again and retouched as it is now, once.
        const done = await retouch(path)
          .catch((error: unknown) => {
            if (stale(error)) return retouch(path);
            throw error;
          })
          .catch((error: unknown) => {
            if (!stale(error)) throw error;
            throw new ToolRefusal(
              "someone is changing it just now, nothing overwritten: try again.",
            );
          });
        if (!done) return;
        for (const index of done.hits.keys()) met.add(index);
        rewritten.push(path);
        changed.push(`  ${path}: ${[...done.hits.values()].reduce((sum, one) => sum + one, 0)}`);
        for (const screen of done.on) shown.add(screen);
      }),
    );
    const absent = edits.flatMap((edit, index) =>
      met.has(index)
        ? []
        : [`No occurrence of ${input.edits ? `edits.${index}, ` : ""}"${clipped(edit.find)}".`],
    );
    const done = changed.length
      ? [`Replaced in ${counted(changed.length, "file")}:\n${changed.sort().join("\n")}`]
      : [];
    if (changed.length === 0 && refusals.lines.length)
      throw new ToolRefusal([...refusals.lines, ...absent].join("\n"));
    const [seen, held] = await Promise.all([
      lookAt(api, input.board, [...shown].sort(), input.look, since),
      checked(api, input.board, rewritten.sort()),
    ]);
    return [
      text([...refusals.lines, ...done, ...absent, ...held, ...seen.notes].join("\n")),
      ...seen.images,
    ];
  },
});

const linesSaid = (query: string, total: number, files: number, shown: FileLinesDTO["shown"]) =>
  total === 0
    ? `No line holds "${query}".`
    : [
        `${counted(total, "line")} in ${counted(files, "file")} (five a file shown, forty files at most):`,
        ...shown.flatMap(({ path, lines }) => [
          path,
          ...lines.map(({ line, text }) => `  ${line}: ${unbroken(text)}`),
        ]),
      ].join("\n");

const search = tool({
  name: "search",
  title: "Search the files",
  description:
    "The lines of the board's screens and parts that hold `query` (plain text, case ignored), by file and line.",
  needs: "read",
  input: z.object({
    board,
    query: z.string().min(1).max(200),
    paths: z.array(filePath).max(500).optional(),
  }),
  run: async (input, api) => {
    if (/[\r\n]/.test(input.query))
      throw new ToolRefusal("Search for one line, or a piece of one.");
    if (!input.paths?.length) {
      const { total, paths, shown } = await linesOf(api, input.board, [input.query]);
      return [text(linesSaid(input.query, total, paths.length, shown))];
    }
    const needle = input.query.toLowerCase();
    const found = new Map<string, FileLinesDTO["shown"][number]["lines"]>();
    let total = 0;
    await eachOf([...new Set(input.paths)], FILES_AT_ONCE, async (path) => {
      const hits: FileLinesDTO["shown"][number]["lines"] = [];
      for (const [index, line] of (await readTarget(api, input.board, path)).content
        .split("\n")
        .entries()) {
        if (!line.toLowerCase().includes(needle)) continue;
        total += 1;
        if (hits.length < 5) hits.push({ line: index + 1, text: clipped(line.trim(), 160) });
      }
      if (hits.length) found.set(path, hits);
    });
    const shown = [...found].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 40);
    return [
      text(
        linesSaid(
          input.query,
          total,
          found.size,
          shown.map(([path, lines]) => ({ path, lines })),
        ),
      ),
    ];
  },
});

/** A proposal's screens as it shows them (PRP-15), or the one of them `path` names. */
async function proposalSeen(
  api: Api,
  id: string,
  { path, size = "small" }: { path?: string | undefined; size?: ImageSize | undefined },
): Promise<Content[]> {
  const at = `/api/v1/proposals/${id}`;
  const { screens } = await api.get<ProposalDTO>(at);
  const paths = screens.map((screen) => screen.path);
  const asked = path === undefined ? screens : screens.filter((screen) => screen.path === path);
  if (asked.length === 0) throw new ToolRefusal(`It changes ${paths.join(", ")}, not ${path}`);
  const seen = await Promise.all(
    asked.slice(0, IMAGES_SHOWN).map(async (screen) => ({
      path: screen.path,
      ...(await pictureAt(api, `${at}/image?screen=${screen.id}&size=${size}&`)),
    })),
  );
  const drawn = seen.flatMap((one) => (one.image ? [one.path] : []));
  const more = paths.slice(IMAGES_SHOWN);
  const notes = [
    ...(drawn.length > 1 ? [`Images, in order: ${drawn.join(", ")}.`] : []),
    ...seen.flatMap((one) => one.notes.map((note) => `${one.path}: ${note}`)),
    ...(path === undefined && more.length
      ? [`Not shown, ${IMAGES_SHOWN} images a call: ${more.join(", ")}. Name one by its path.`]
      : []),
  ];
  return [
    ...seen.flatMap(({ image }) => image ?? []),
    ...(notes.length ? [text(notes.join("\n"))] : []),
  ];
}

const look = tool({
  name: "look",
  title: "Look at a screen or a section",
  description:
    "The image of a screen as the board draws it (a lossless WebP), or of a section with its screens laid out and what is drawn over them (a PNG; the hand-drawn stroke only near), answered once drawn. `write` and `replace` already show the screens they change, when one or two: look is for the others. `large` only to check a detail.",
  needs: "read",
  input: z.object({
    board,
    path: z.string().min(1).max(200).optional().describe('A screen, as "home.html".'),
    section: nameOrId.optional().describe("A section, by name or id."),
    proposal: z
      .uuid()
      .optional()
      .describe("An id: its screens as it shows them, or the one at `path`."),
    size: z.enum(IMAGE_SIZES).optional(),
  }),
  run: async (input, api) => {
    if (input.proposal && !input.section) return proposalSeen(api, input.proposal, input);
    if (input.proposal || (input.path === undefined) === (input.section === undefined)) {
      throw new ToolRefusal(
        "Name one thing to look at: a screen's `path`, a `section` or a `proposal`.",
      );
    }
    const { image, notes } = await pictureAt(
      api,
      input.section
        ? `${boardAt(input.board)}/sections/${(await new Names(api, input.board).section(input.section)).id}/image?`
        : screenImageAt(input.board, input.path ?? "", input.size ?? "small"),
    );
    return [...(image ? [image] : []), ...(notes.length ? [text(notes.join("\n"))] : [])];
  },
});

export const fileTools = { read, write, replace, search, look };
