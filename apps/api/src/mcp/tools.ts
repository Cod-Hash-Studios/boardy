import { SHARE_ACCESS } from "@app/types/modules/access/enums";
import type { AgentCapability } from "@app/types/modules/agents/enums";
import type { BoardDTO, PageDTO } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { PROJECT_LIMITS } from "@app/types/modules/projects/limits";
import type {
  AssetDTO,
  BoardCopyDTO,
  BoardOutlineDTO,
  UploadAddressDTO,
  UploadBatchDTO,
} from "@app/types/modules/screens/dto";
import { z } from "zod";
import { addressesFor, givenTo } from "./addresses";
import { context, elementOf } from "./brief";
import { deliveryOf, design, designOf } from "./design";
import { draw } from "./drawing";
import { fileTools } from "./files";
import { GUIDE, GUIDE_TOPICS } from "./guide";
import { move, stayedBehind, withHeld } from "./moving";
import { Names, sectionOn, sectionsOf } from "./names";
import { propose } from "./proposals";
import { pin, references } from "./references";
import { barred, counted, faulted, oneLine, quoted, short, some, speaker } from "./said";
import {
  type Api,
  type Asked,
  board,
  boardAt,
  enc,
  nameOrId,
  round,
  sendChanges,
  type Tool,
  ToolRefusal,
  text,
  tool,
} from "./tool";

/**
 * The connector's tools, cut by gesture, not one per route (`docs/features/agents/agent-links.md`, "The connector").
 * Each calls our own API as the caller's link, so a route's checks stay the route's: its scope, its
 * capability, its bounds, its audit entry, its budget.
 */

async function everyBoard(api: Api): Promise<string> {
  const projects = await api.get<{ id: string; name: string }[]>("/api/v1/projects");
  if (projects.length === 0) return "This link opens no project yet.";
  const lines: string[] = [];
  const addresses = await addressesFor(api.person);
  for (const project of projects) {
    lines.push(`Project "${oneLine(project.name)}" (project: ${project.id})`);
    const boards = await api.get<{ id: string; name: string }[]>(
      `/api/v1/projects/${project.id}/boards`,
    );
    for (const one of boards) lines.push(`  Board "${oneLine(one.name)}" (board: ${one.id})`);
  }
  lines.push(
    "",
    `Link of a board: ${addresses("<board id>")}`,
    "Call outline with a board's id to read what it holds.",
  );
  return lines.join("\n");
}

/** The names told apart by their ids: those several share, and those a line cannot say as they are. */
function sharedIn(among: readonly { name: string }[]): ReadonlySet<string> {
  const names = among.map((one) => one.name);
  return new Set(
    names.filter(
      (name, index) => name === "" || name !== oneLine(name) || names.indexOf(name) < index,
    ),
  );
}

const titled = (path: string, title: string) =>
  title === path.replace(/\.html$/, "") ? path : `${path} "${oneLine(title)}"`;

const placed = (one: { x: number; y: number; w: number; h: number }) =>
  `at ${round(one.x)},${round(one.y)}, ${round(one.w)}×${round(one.h)}`;

const warned = (warning: OutlineScreen["warnings"][number]) =>
  Object.values(warning)
    .filter((value) => typeof value === "string" || typeof value === "number")
    .map((value) => quoted(String(value)))
    .join(" ");

type OutlineScreen = BoardOutlineDTO["screens"][number];
type Detail = "objects" | "assets" | undefined;

function screenLine(screen: PageDTO["screens"][number], note: OutlineScreen | undefined): string {
  const flags = [
    note?.missingParts.length ? `missing parts: ${some(note.missingParts.map(quoted), 20)}` : "",
    note?.warnings.length ? `warnings: ${note.warnings.map(warned).join(", ")}` : "",
    note?.faults.length ? `faults: ${faulted(note.faults)}` : "",
  ].filter(Boolean);
  return `${titled(screen.path, screen.title)} ${placed(screen)}${flags.length ? ` [${flags.join("; ")}]` : ""}`;
}

/** Past it, an answer lists sections and counts their screens: a thousand lines pass what a call may answer. */
const SCREENS_LISTED = 200;

/** What a page's lines leave out: the screens but those written, or all but one section. */
interface Narrowed {
  only?: ReadonlySet<string>;
  section?: string;
  /** The drawings already listed by the calls before. */
  skip?: number;
}

function pageLines(
  page: PageDTO,
  head: string,
  outline: BoardOutlineDTO,
  detail: Detail,
  { only, section: alone, skip = 0 }: Narrowed = {},
): string[] {
  const noted = new Map(outline.screens.map((screen) => [screen.id, screen]));
  if (only) {
    const screens = page.screens.filter((screen) => only.has(screen.path));
    return [head, ...screens.map((screen) => `  ${screenLine(screen, noted.get(screen.id))}`)];
  }
  const sections = sectionsOf(page);
  const shared = sharedIn(sections);
  const lines = [head];
  /** What a section holds at any depth, itself with it; `null`, the whole page. */
  const within = (parentId: string | null) => {
    const held = new Set([parentId]);
    // A section is found under its holder whatever their order: a pass a level, four at most.
    for (let size = 0; size !== held.size; ) {
      size = held.size;
      for (const node of sections) if (held.has(node.parentId)) held.add(node.id);
    }
    return held;
  };
  const shown = within(alone ?? null);
  const count = page.screens.filter((screen) => shown.has(screen.parentId)).length;
  const folded = count > SCREENS_LISTED;
  if (folded)
    lines.push(
      `  ${count} screens: each section says how many are its own; name one in \`section\`.`,
    );
  const screensUnder = (parentId: string | null, indent: string, listed: boolean) => {
    const own = page.screens.filter((one) => one.parentId === parentId);
    for (const screen of listed ? own.slice(0, SCREENS_LISTED) : [])
      lines.push(`${indent}${screenLine(screen, noted.get(screen.id))}`);
    if (listed && own.length > SCREENS_LISTED)
      lines.push(`${indent}and ${own.length - SCREENS_LISTED} more: search finds one by its name`);
  };
  const sectionUnder = (section: (typeof sections)[number], indent: string) => {
    const id = shared.has(section.name) ? ` (section: ${section.id})` : "";
    const own = page.screens.filter((one) => one.parentId === section.id);
    const listed = !folded || section.id === alone;
    const warned = own.filter((one) => {
      const note = noted.get(one.id);
      return note && [note.missingParts, note.warnings, note.faults].some((all) => all.length > 0);
    }).length;
    const said = listed
      ? ""
      : `: ${counted(own.length, "screen")}${warned ? `, ${warned} with a warning` : ""}`;
    lines.push(`${indent}Section "${oneLine(section.name)}"${id} ${placed(section)}${said}`);
    for (const one of sections) if (one.parentId === section.id) sectionUnder(one, `${indent}  `);
    screensUnder(section.id, `${indent}  `, listed);
  };
  if (alone) {
    for (const section of sections) if (section.id === alone) sectionUnder(section, "  ");
  } else {
    for (const section of sections) if (section.parentId === null) sectionUnder(section, "  ");
    screensUnder(null, "  ", true);
  }
  const drawn = page.nodes.filter(
    (node) => node.kind === "object" && node.object && shown.has(node.parentId),
  );
  if (detail === "objects") lines.push(...drawnLines(page, drawn, shared, skip));
  else if (drawn.length && !alone) lines.push(`  Drawn on the page: ${drawn.length}`);
  if (lines.length === 1) lines.push("  (empty)");
  return lines;
}

/** A page of thousands of drawings is not listed whole: these a call, then a count. */
const DRAWN_LISTED = 200;

/** What is drawn, a line each with its id, and the section that holds it, by its id too when names repeat. */
function drawnLines(
  page: PageDTO,
  drawn: PageDTO["nodes"],
  shared: ReadonlySet<string>,
  skip: number,
): string[] {
  if (drawn.length === 0) return [];
  const names = new Map<string, string>([
    ...page.screens.map((screen) => [screen.id, screen.path] as const),
    ...page.nodes.map(
      (node) =>
        [
          node.id,
          node.kind === "object"
            ? `object ${node.id}`
            : `section "${oneLine(node.name)}"${shared.has(node.name) ? ` (section: ${node.id})` : ""}`,
        ] as const,
    ),
  ]);
  const heldBy = (node: PageDTO["nodes"][number]) => {
    const { group, locked, layer } = node.object ?? {};
    return [
      node.parentId ? `, in ${names.get(node.parentId) ?? node.parentId}` : "",
      group ? `, group ${group.map(oneLine).join(" in ")}` : "",
      locked ? ", locked" : "",
      layer ? `, layer ${layer}` : "",
    ].join("");
  };
  const listed = drawn.slice(skip, skip + DRAWN_LISTED);
  const left = drawn.length - skip - listed.length;
  return [
    `  Drawn on the page${skip ? `, ${skip} skipped` : ""}:`,
    ...listed.map(
      (node) =>
        `    ${drawingOf(node, names)} (object: ${node.id}) ${placed(node)}${heldBy(node)}${node.color ? ` in ${node.color}` : ""}`,
    ),
    ...(left > 0 ? [`    and ${left} more: \`skip\` ${skip + listed.length} lists the next`] : []),
  ];
}

/** A drawing's words, quoted on one line, their beginning past 80 characters; nothing with none. */
function wordsOf(text: string | undefined): string {
  if (!text) return "";
  const lines = text.split("\n").map((line) => line.trim());
  return ` "${short(lines.filter(Boolean).join(" / "), 80)}"`;
}

/** What an object drawn on a page is, in a line: a text's words, a shape's kind, an arrow's ends. */
function drawingOf(node: PageDTO["nodes"][number], names: Map<string, string>): string {
  const object = node.object;
  switch (object?.kind) {
    case "note":
      return `Text${wordsOf(object.text)}`;
    case "shape":
      return `${object.shape[0]?.toUpperCase()}${object.shape.slice(1)}${wordsOf(object.text)}${object.fill ? ` filled ${object.fill}` : ""}`;
    case "arrow": {
      const end = (id: string | null) => (id ? (names.get(id) ?? id) : "a point");
      return `${object.head === "none" ? "Line" : "Arrow"} from ${end(object.fromId)} to ${end(object.toId)}${wordsOf(object.label?.text)}`;
    }
    case "draw":
      return "Drawing";
    case "image":
      return "Image";
    default:
      return "Object";
  }
}

/** Past it, the images a board uses are counted: `detail` lists them. */
const ASSETS_NAMED = 20;

/** The project's images, fonts and videos: those the board loads, the others counted. */
function assetLines(assets: BoardOutlineDTO["assets"], detail: Detail): string[] {
  if (assets.length === 0) return [];
  if (detail === "assets") {
    const said = (used: boolean | null) =>
      used === null ? "not known yet whether used" : used ? "used" : "not used on this board";
    return [
      "Assets of the project:",
      ...assets.map((one) => `  ${one.path}, ${one.size} bytes, ${said(one.used)}`),
    ];
  }
  const used = assets.filter((one) => one.used).map((one) => one.path);
  const others = assets.length - used.length;
  return [
    [
      used.length ? `Assets used here: ${some(used, ASSETS_NAMED)}` : "",
      others
        ? `${used.length ? "" : "Assets: "}${others} ${used.length ? "more " : ""}in the project`
        : "",
    ]
      .filter(Boolean)
      .join("; "),
  ];
}

/** Past it, the screens including a part are counted. */
const USERS_NAMED = 10;

/** The parts the same screens include, on one line. */
function partLines(parts: BoardOutlineDTO["parts"]): string[] {
  const by = new Map<string, string[]>();
  for (const { path, usedBy } of parts) {
    const screens = usedBy.length ? some(usedBy, USERS_NAMED) : "no screen yet";
    by.set(screens, [...(by.get(screens) ?? []), path]);
  }
  return [...by].map(([screens, paths]) => `  ${paths.join(", ")} (in ${screens})`);
}

async function oneBoard(
  api: Api,
  boardId: string,
  asked: { page?: string; section?: string; since?: string; detail?: Detail; skip?: number },
): Promise<string> {
  const { detail, skip } = asked;
  // A section is listed whole: what changed is said of the board.
  const since = asked.section === undefined ? asked.since : undefined;
  const [outline, held] = await Promise.all([
    api.get<BoardOutlineDTO>(`${boardAt(boardId)}/outline${since ? `?since=${enc(since)}` : ""}`),
    api.get<BoardDTO>(boardAt(boardId)),
  ]);
  const names = new Names(api, boardId);
  const only = asked.page === undefined ? undefined : await names.page(asked.page);
  if (only && !held.pages.some((tab) => tab.id === only)) {
    throw new ToolRefusal(
      `This board has no page ${only}: read outline without \`page\` for its pages.`,
    );
  }
  const { changes } = outline;
  const until = `As of ${outline.asOf}`;
  const lines = [
    `Board "${oneLine(outline.name)}" (board: ${outline.boardId}, project: ${outline.projectId})`,
    await givenTo(api.person, boardId, only),
  ];
  const shared = sharedIn(held.pages);
  const headOf = (tab: { id: string; name: string }) =>
    `Page "${oneLine(tab.name)}"${shared.has(tab.name) ? ` (page: ${tab.id})` : ""}`;
  const read = async (tab: { id: string }) =>
    tab.id === held.page.id ? held.page : await api.get<PageDTO>(`/api/v1/pages/${tab.id}`);
  const tabs = only ? held.pages.filter((tab) => tab.id === only) : held.pages;

  if (asked.section !== undefined) {
    const { id } = await names.section(asked.section, only);
    for (const tab of tabs) {
      const page = await read(tab);
      if (sectionsOf(page).some((one) => one.id === id))
        return [
          ...lines,
          ...pageLines(page, headOf(tab), outline, detail, { section: id, skip }),
          until,
        ].join("\n");
    }
    throw new ToolRefusal(`This board has no section ${asked.section}: read outline without it.`);
  }
  if (changes) {
    const written = new Set(changes.screens);
    for (const tab of tabs) {
      const whole = changes.pages.includes(tab.id);
      const on = outline.screens.some((one) => one.pageId === tab.id && written.has(one.path));
      if (whole || on)
        lines.push(
          ...pageLines(
            await read(tab),
            headOf(tab),
            outline,
            detail,
            whole ? {} : { only: written },
          ),
        );
    }
    const parts = outline.parts.filter((part) => changes.parts.includes(part.path));
    if (parts.length) lines.push("Parts written:", ...partLines(parts));
    if (changes.variables) lines.push("variables.css written");
    if (changes.assets.length) lines.push(`Assets added: ${changes.assets.join(", ")}`);
    if (changes.removed.length)
      lines.push(
        `Archived: ${changes.removed.map((one) => `${one.kind} "${oneLine(one.name)}"`).join(", ")}`,
      );
    if (lines.length === 2) lines.push("Nothing changed since.");
    return [...lines, until].join("\n");
  }
  if (since) lines.push("What changed since cannot be told: here is the whole.");
  for (const tab of tabs)
    lines.push(...pageLines(await read(tab), headOf(tab), outline, detail, { skip }));
  if (only && held.pages.length > 1)
    lines.push(
      `Other pages: ${held.pages
        .filter((tab) => tab.id !== only)
        .map((tab) => headOf(tab).slice("Page ".length))
        .join(", ")}`,
    );
  if (outline.parts.length) lines.push("Parts:", ...partLines(outline.parts));
  lines.push(
    outline.variables.sha256 ? "variables.css: written" : "No variables.css",
    ...assetLines(outline.assets, detail),
    until,
  );
  return lines.join("\n");
}

const outline = tool({
  name: "outline",
  title: "Read what a board holds",
  description:
    "With no board: the projects and boards this link opens. With a board: its pages, sections and screens with their places (the page's pixels, in a section too), its parts, its variables sheet; drawings and assets counted. Read it before writing; then `since` gives only what changed.",
  needs: "read",
  input: z.object({
    board: board.optional().describe("Its id; without, they are listed."),
    page: nameOrId.optional().describe("With a board: this page alone, by name or id."),
    section: nameOrId
      .optional()
      .describe("This section alone; past 200 screens, others are counted."),
    since: z.iso
      .datetime()
      .optional()
      .describe('The "As of" of your last outline: only what changed or was archived since.'),
    detail: z
      .enum(["objects", "assets", "design", "delivery"])
      .optional()
      .describe(
        "Also list what is drawn, with ids and the section holding each, or every asset; `design`: instead, the values and blocks its files repeat, with a token for each; `delivery`: topic 'code'.",
      ),
    skip: z
      .int()
      .nonnegative()
      .optional()
      .describe("Drawings listed already: 200 a page each time."),
  }),
  run: async (input, api) => {
    if (!input.board) return [text(await everyBoard(api))];
    const { board: boardId, detail, ...asked } = input;
    return [
      text(
        detail === "design"
          ? await designOf(api, boardId, asked)
          : detail === "delivery"
            ? await deliveryOf(api, boardId)
            : await oneBoard(api, boardId, { ...asked, detail }),
      ),
    ];
  },
});

const place = z.object({
  what: nameOrId.describe("A screen's path, a section's name or id, or a drawn object's id."),
  x: z.number(),
  y: z.number(),
  w: z.number().optional().describe("A new width; a screen's height follows its content."),
  h: z.number().optional(),
  into: nameOrId
    .nullable()
    .optional()
    .describe(
      "The section that holds it from now on, one drawn in this call too, by its name; null for the page itself.",
    ),
});

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The deepest frame that holds the point, the smallest on a tie; `null` for the page itself. */
function holderUnder(frames: ReadonlyMap<string, Frame>, x: number, y: number): string | null {
  let found: { id: string; area: number } | null = null;
  for (const [id, frame] of frames) {
    if (x < frame.x || x >= frame.x + frame.w || y < frame.y || y >= frame.y + frame.h) continue;
    const area = frame.w * frame.h;
    if (!found || area < found.area) found = { id, area };
  }
  return found?.id ?? null;
}

const arrange = tool({
  name: "arrange",
  title: "Arrange a page",
  description:
    "One batch on a page: sections drawn, screens, sections and drawn objects placed, sized or moved into a section, sections renamed. A section takes along what it holds and the drawings lying entirely inside it. Read outline first for the places.",
  needs: "arrange",
  input: z.object({
    board: board.optional().describe("The page's board, when `page` is a name."),
    page: nameOrId.describe("The page, by name or id."),
    sections: z
      .array(
        z.object({
          name: z.string().max(80),
          x: z.number(),
          y: z.number(),
          w: z.number(),
          h: z.number(),
          into: nameOrId.optional().describe("The section that holds it; none for the page."),
        }),
      )
      .max(50)
      .optional()
      .describe("Sections to draw."),
    place: z.array(place).max(400).optional(),
    rename: z
      .array(z.object({ section: nameOrId, name: z.string().max(80) }))
      .max(50)
      .optional(),
  }),
  run: async (input, api) => {
    const pageId = await new Names(api, input.board).page(input.page);
    const page = await api.get<PageDTO>(`/api/v1/pages/${pageId}`);
    const screens = new Map(page.screens.map((screen) => [screen.path, screen]));
    const nodes = new Map(page.nodes.map((node) => [node.id, node]));
    const asked: Asked[] = [];
    const drawn = (input.sections ?? []).map((one) => ({ ...one, id: crypto.randomUUID() }));
    // The page's zones and sections as this batch leaves them: where a screen placed lands.
    const frames = new Map<string, Frame>(
      page.nodes.filter((node) => node.kind !== "object").map((node) => [node.id, node]),
    );
    const places = (input.place ?? []).map((one, index) => ({
      ...one,
      what: screens.has(one.what) ? one.what : sectionOn(page, one.what, `place.${index}.what`),
      into: one.into ? sectionOn(page, one.into, `place.${index}.into`, drawn) : one.into,
    }));
    for (const one of places) {
      const node = nodes.get(one.what);
      if (node && node.kind !== "object")
        frames.set(node.id, { x: one.x, y: one.y, w: one.w ?? node.w, h: one.h ?? node.h });
    }
    for (const [index, { id, into: holder, ...shape }] of drawn.entries()) {
      // One drawn in the same call holds only what comes after it.
      const into =
        holder === undefined
          ? undefined
          : sectionOn(page, holder, `sections.${index}.into`, drawn.slice(0, index));
      frames.set(id, shape);
      // On the page itself a section is the page's own kind (`docs/features/boards/board.md`).
      asked.push({
        from: `sections.${index}`,
        change: {
          op: "create",
          id,
          kind: into ? "section" : "zone",
          parentId: into ?? null,
          ...shape,
        },
      });
    }
    for (const [index, { what, x, y, w, h, into }] of places.entries()) {
      const from = `place.${index}`;
      const screen = screens.get(what);
      const node = screen ? undefined : nodes.get(what);
      if (!screen && !node) {
        throw new ToolRefusal(
          `${from}.what: "${what}" is neither a screen's path nor a section's id on this page: read outline again.`,
        );
      }
      if (node?.object) {
        const sized = node.object.kind === "shape" || node.object.kind === "image";
        if ((w !== undefined || h !== undefined) && !sized)
          throw new ToolRefusal(`${from}.w: only a shape or an image is sized.`);
      }
      const id = screen?.id ?? what;
      const suffix = screen ? "Screen" : "";
      // A screen placed with no holder named is held by the deepest section under its centre, as
      // one dropped there by hand is, a section drawn or placed in this batch included: what holds
      // it then carries it along when the page is re-laid.
      const landed =
        screen && into === undefined
          ? holderUnder(frames, x + (w ?? screen.w) / 2, y + (h ?? screen.h) / 2)
          : undefined;
      const holder = into !== undefined ? into : landed;
      asked.push({
        from,
        change:
          holder === undefined || (screen && into === undefined && holder === screen.parentId)
            ? { op: `move${suffix}`, id, x, y }
            : { op: `reparent${suffix}`, id, parentId: holder, x, y },
      });
      if (w !== undefined) {
        const height = h ?? screen?.h ?? node?.h ?? w;
        asked.push({ from, change: { op: `resize${suffix}`, id, x, y, w, h: height } });
      }
    }
    for (const [index, { section, name }] of (input.rename ?? []).entries()) {
      asked.push({
        from: `rename.${index}`,
        change: { op: "rename", id: sectionOn(page, section, `rename.${index}.section`), name },
      });
    }
    if (asked.length === 0) throw new ToolRefusal("Nothing to arrange: give at least one change.");
    const { applied, notes } = await sendChanges(api, pageId, asked, true);
    const moved = places.map(({ what }) => what).filter((what) => nodes.get(what)?.object === null);
    return [
      text(
        [
          `Applied ${applied} of ${asked.length}.`,
          drawn.length
            ? `Drawn:\n${drawn.map(({ name, id }) => `  "${oneLine(name)}" (section: ${id})`).join("\n")}`
            : "",
          notes,
          stayedBehind(
            page,
            moved,
            places.map(({ what }) => what),
          ),
        ]
          .filter(Boolean)
          .join("\n"),
      ),
    ];
  },
});

const comment = tool({
  name: "comment",
  title: "Read and answer the remarks handed to you",
  description:
    "With no thread: the remarks people pinned on screens and handed to this agent, each with its thread's id. With a thread: `reply` answers it; `done` says the remark is dealt with, `reply` then saying what was changed.",
  needs: "comment",
  input: z.object({
    thread: z.uuid().optional(),
    reply: z.string().min(1).max(4000).optional(),
    done: z.boolean().optional(),
  }),
  run: async (input, api) => {
    if (!input.thread) {
      const threads = await api.get<ThreadDTO[]>("/api/v1/agent/threads");
      if (threads.length === 0) return [text("No remark is handed to you.")];
      return [
        text(
          threads
            .map((thread) =>
              [
                `Thread ${thread.id} on the screen "${oneLine(thread.screen.title)}" (screen: ${thread.screen.id}, board: ${thread.boardId}), pinned at ${Math.round(thread.x * 100)} % across and ${Math.round(thread.y * 100)} % down${thread.element ? `, on ${elementOf(thread)}` : ""}${thread.handledAt ? ", already said done" : ""}:`,
                ...thread.comments.flatMap((one) => [
                  `  ${speaker(one.author, api.person)}:`,
                  ...barred(one.body, "    "),
                ]),
              ].join("\n"),
            )
            .join("\n\n"),
        ),
      ];
    }
    if (input.done) {
      await api.send("POST", `/api/v1/threads/${input.thread}/handled`, { comment: input.reply });
      return [text("Said done: its person sees it and resolves the thread.")];
    }
    if (!input.reply)
      throw new ToolRefusal("Give a `reply`, or `done` once the remark is dealt with.");
    await api.send("POST", `/api/v1/threads/${input.thread}/comments`, { body: input.reply });
    return [text("Answered.")];
  },
});

const upload = tool({
  name: "upload",
  title: "Send files from your disk",
  description:
    'Sends what is on your disk from your terminal, no byte passing through this conversation: a whole folder of screens ("home.html"), parts ("parts/nav.html") and "variables.css", and the project\'s assets, which screens load by their path: images ("assets/logo.png": png, jpg, webp, gif, svg; 10 MB at most), fonts ("assets/inter.woff2") and videos ("assets/demo.mp4": mp4, webm, mov; 200 MB at most). Give the `board` alone: it answers the commands to run, for thousands of files as for one, each new screen at the place you give it. HTML you have in a file goes this way: never retype it in `write`. For a drawing you can write yourself, prefer inline SVG in the screen.',
  needs: "write_screens",
  input: z.object({
    board,
    path: z
      .string()
      .regex(/^assets\/[^/]+$/)
      .max(200)
      .optional()
      .describe('One file alone: where screens load it from, as "assets/logo.png".'),
    mediaType: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe('Its type, as "image/png" or "video/mp4".'),
    size: z
      .int()
      .positive()
      .optional()
      .describe("Its exact size in bytes, as `wc -c < file` says it."),
    overwrite: z.boolean().optional().describe("Write over files the project has already."),
    data: z.base64().min(1).optional().describe("One small image in base64: costly, avoid."),
  }),
  run: async (input, api) => {
    const projectOf = async () =>
      (await api.get<BoardOutlineDTO>(`${boardAt(input.board)}/outline`)).projectId;
    if (input.data !== undefined) {
      if (!input.path || !input.mediaType)
        throw new ToolRefusal("Give the `path` and the `mediaType` of the file in `data`.");
      const name = input.path.slice("assets/".length);
      const made = await api.send<AssetDTO>(
        "PUT",
        `/api/v1/projects/${await projectOf()}/assets/${enc(name)}`,
        { mediaType: input.mediaType, data: input.data },
      );
      return [text(`Added: ${made.path}, ${made.size} bytes. Screens load it by that path.`)];
    }
    if (!input.path && !input.mediaType && !input.size) {
      const query = input.overwrite ? "?overwrite=true" : "";
      const { command, folder } = await api.get<UploadBatchDTO>(
        `${boardAt(input.board)}/upload-batch${query}`,
      );
      return [
        text(
          `A few assets, your files in the braces, each becoming assets/<its name>:
${command}

A folder with screens at its root, parts/, assets/ and variables.css, run from inside it:
${folder}

A file drawings/<name>.json in the folder, {"page": name or id, "add": as draw takes it, 1,000 at most}, is drawn on that page after the screens, once.

A new screen's place goes after its path, percent-encoded: home.html?title=Home&page=Page%201&section=Checkout&x=80&y=80&w=1200&h=900, each optional; at \`x\` and \`y\` it falls in the section under it, so create the sections first with arrange. Write one such line a screen in a file with a script, and send it in place of the last line: s < places.txt. 30 minutes.`,
        ),
      ];
    }
    if (!input.path || !input.mediaType || !input.size)
      throw new ToolRefusal(
        "Give the file's `path`, `mediaType` and `size` in bytes, or the `board` alone for several.",
      );
    const query = new URLSearchParams({
      name: input.path.slice("assets/".length),
      mediaType: input.mediaType,
      size: String(input.size),
    });
    const address = await api.get<UploadAddressDTO>(
      `/api/v1/projects/${await projectOf()}/upload-address?${query}`,
    );
    return [
      text(
        `Run this command from your terminal, its <file> replaced by the file on your disk; it answers {"path","sha256","size"} once stored, and screens then load the file by its path. The address takes one file, within 30 minutes.\n\n${address.path}:\n${address.command}`,
      ),
    ];
  },
});

const share = tool({
  name: "share",
  title: "Share a board or a project with someone",
  description:
    "Gives a person, by their email address, access to a board or to a whole project: view, comment or edit, never more than your own person holds. They are sent an invitation. Only when your person asks for it.",
  needs: "invite",
  input: z.object({
    board: board.optional(),
    project: z.uuid().optional().describe("A whole project, in place of one board."),
    email: z.email(),
    access: z.enum(SHARE_ACCESS),
  }),
  run: async (input, api) => {
    if ((input.board === undefined) === (input.project === undefined)) {
      throw new ToolRefusal("Name one thing to share: a `board` or a `project`.");
    }
    const target = input.board
      ? { kind: "board", id: input.board }
      : { kind: "project", id: input.project };
    await api.send("POST", "/api/v1/shares", {
      target,
      email: input.email,
      access: input.access,
    });
    return [text(`Shared with ${input.email}: ${input.access}. They are told by email.`)];
  },
});

const duplicate = tool({
  name: "duplicate",
  title: "Copy a board",
  description:
    "Copies a board whole under a new name, into its own project or another your link may create boards in: its pages, sections, objects, screens, parts and images, not its history, comments or shares. Answers the copy's id, which `outline` then reads.",
  needs: "manage",
  input: z.object({
    board,
    project: z.uuid().optional().describe("The copy's project, by id; the board's own without."),
    name: z.string().min(BOARD_LIMITS.nameMin).max(BOARD_LIMITS.name).describe("The copy's name."),
  }),
  run: async (input, api) => {
    const projectId =
      input.project ?? (await api.get<BoardDTO>(`/api/v1/boards/${input.board}`)).projectId;
    const made = await api.send<BoardCopyDTO>("POST", `/api/v1/boards/${input.board}/copies`, {
      projectId,
      name: input.name,
    });
    return [
      text(
        `Copied: board ${made.id} "${oneLine(made.name)}" in project ${made.projectId}, ${made.pages} pages and ${made.screens} screens. Its screens' images are being drawn.\n${await givenTo(api.person, made.id)}`,
      ),
    ];
  },
});

const createBoard = tool({
  name: "create",
  title: "Create a board",
  description:
    "Creates an empty board in a project this link opens, with its first page. Answers both ids: write its screens next.",
  needs: "manage",
  input: z.object({
    project: z.uuid().describe("The project's id, as outline lists it."),
    name: z.string().min(BOARD_LIMITS.nameMin).max(BOARD_LIMITS.name).describe("The board's name."),
  }),
  run: async (input, api) => {
    const made = await api.send<BoardDTO>("POST", `/api/v1/projects/${input.project}/boards`, {
      name: input.name,
    });
    return [
      text(
        `Created: board ${made.id} "${oneLine(made.name)}", its first page ${made.page.id} "${oneLine(made.page.name)}".\n${await givenTo(api.person, made.id)}`,
      ),
    ];
  },
});

const addPage = tool({
  name: "page",
  title: "Add or rename a page",
  description:
    "Adds a page at the end of a board's tabs, or, with `page`, renames that page. Answers its id, which write and arrange take. One page holds a whole project, a flow or a feature being a section of it: add one only when your person asks for a page.",
  needs: "arrange",
  input: z
    .object({
      board: board.optional().describe("The board a new page is added to, as `outline` lists it."),
      page: z.uuid().optional().describe("The page to rename, by its id."),
      name: z.string().min(1).max(BOARD_LIMITS.pageName).describe("The page's name."),
    })
    .refine((input) => (input.board === undefined) !== (input.page === undefined), {
      message: "Name a board to add a page to, or a page to rename, not both",
    }),
  run: async (input, api) => {
    if (input.page) {
      const held = await api.get<PageDTO>(`/api/v1/pages/${input.page}`);
      const renamed = await api.send<PageDTO>(
        "PATCH",
        `/api/v1/pages/${input.page}`,
        { name: input.name },
        { revision: held.revision },
      );
      return [text(`Renamed: page ${renamed.id} "${oneLine(renamed.name)}".`)];
    }
    const at = boardAt(input.board ?? "");
    const detail = await api.get<BoardDTO>(at);
    const made = await api.send<PageDTO>("POST", `${at}/pages`, {
      name: input.name,
      position: detail.pages.length,
    });
    return [
      text(
        `Added: page ${made.id} "${oneLine(made.name)}".\n${await givenTo(api.person, detail.id, made.id)}`,
      ),
    ];
  },
});

/** The organization's folders, the projects of the product's words (14/12/2026). */
const folder = tool({
  name: "folder",
  title: "Make a folder",
  description:
    "Makes a folder (a project) in the organization; a link opened on some projects alone makes none. Answers its id: create makes its boards.",
  needs: "manage",
  input: z.object({
    name: z.string().min(1).max(PROJECT_LIMITS.name).describe("The folder's name."),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional()
      .describe("Its logo's colour, like #ff7a45, the default."),
  }),
  run: async (input, api) => {
    const made = await api.send<ProjectDTO>("POST", "/api/v1/projects", {
      name: input.name,
      logo: { color: input.color ?? "#ff7a45" },
    });
    return [text(`Made: folder ${made.id} "${oneLine(made.name)}".`)];
  },
});

const rename = tool({
  name: "rename",
  title: "Rename a folder or a board",
  description:
    "Gives a folder (a project) or a board another name. A page is renamed by page, a screen's file by move.",
  needs: "manage",
  input: z
    .object({
      project: z.uuid().optional().describe("The folder, as `outline` lists it."),
      board: board.optional(),
      name: z.string().min(1).max(PROJECT_LIMITS.name).describe("Its new name."),
    })
    .refine((input) => (input.project === undefined) !== (input.board === undefined), {
      message: "Name a folder or a board, not both",
    }),
  run: async (input, api) => {
    if (input.project) {
      const at = `/api/v1/projects/${input.project}`;
      const held = await api.get<ProjectDTO>(at);
      const renamed = await api.send<ProjectDTO>(
        "PATCH",
        at,
        { name: input.name },
        { revision: held.revision },
      );
      return [text(`Renamed: folder ${renamed.id} "${oneLine(renamed.name)}".`)];
    }
    const at = boardAt(input.board ?? "");
    const held = await api.get<BoardDTO>(at);
    const renamed = await api.send<BoardDTO>(
      "PATCH",
      at,
      { name: input.name },
      { revision: held.revision },
    );
    return [text(`Renamed: board ${renamed.id} "${oneLine(renamed.name)}".`)];
  },
});

const archive = tool({
  name: "archive",
  title: "Archive a folder, a board, a page or an empty section",
  description:
    "Moves a folder (a project) with its boards, a board, a page, or a section that holds no screen, to the organization's archives, as a person's archiving does: gone from the boards, restored from the archives by a person. Nothing is deleted for good. A board's last page stays.",
  needs: "delete",
  input: z
    .object({
      project: z.uuid().optional().describe("The folder, as `outline` lists it."),
      board: board.optional(),
      page: z.uuid().optional().describe("The page, by its id."),
      section: nameOrId.optional().describe("With its `board`: that section alone."),
    })
    .refine(
      ({ project, board: ofBoard, page, section }) =>
        section === undefined
          ? [project, ofBoard, page].filter((one) => one !== undefined).length === 1
          : ofBoard !== undefined && project === undefined && page === undefined,
      { message: "Name one folder, board or page, or a section with its board" },
    ),
  run: async (input, api) => {
    if (input.section !== undefined && input.board !== undefined)
      return [text(await archiveSection(api, input.board, input.section))];
    const [kind, path] = input.project
      ? ["folder", `/api/v1/projects/${input.project}`]
      : input.board
        ? ["board", boardAt(input.board)]
        : ["page", `/api/v1/pages/${input.page}`];
    await api.remove(path);
    return [
      text(
        `Archived: ${kind} ${input.project ?? input.board ?? input.page}. A person restores it from the archives.`,
      ),
    ];
  },
});

/** A screen is a person's to remove: a section goes once it holds none, its drawings with it. */
async function archiveSection(api: Api, boardId: string, value: string): Promise<string> {
  const names = new Names(api, boardId);
  const { id } = await names.section(value);
  const page = (await names.pagesBut("")).find((one) =>
    sectionsOf(one).some((section) => section.id === id),
  );
  if (!page) throw new ToolRefusal(`This board has no section ${value}: read outline again.`);
  const held = withHeld(page, [id]);
  const screens = page.screens.filter((screen) => held.has(screen.parentId ?? "")).length;
  if (screens > 0)
    throw new ToolRefusal(
      `It holds ${counted(screens, "screen")}: move them out first, or ask your person to remove it.`,
    );
  await api.remove(`/api/v1/nodes/${id}`);
  return `Archived: section ${id}, with what was drawn in it. A person restores it from the archives.`;
}

const guide = tool({
  name: "guide",
  title: "Read how to draw well",
  description: `How a screen is written for Boardy, by topic: ${GUIDE_TOPICS.map((topic) => `${topic} (${GUIDE[topic].about})`).join("; ")}. Read "screens" before a first screen.`,
  needs: "read",
  input: z.object({ topic: z.enum(GUIDE_TOPICS) }),
  run: async (input) => [text(GUIDE[input.topic].text)],
});

/** In the order an agent meets them. */
export const TOOLS: readonly Tool[] = [
  outline,
  context,
  references,
  pin,
  fileTools.read,
  fileTools.write,
  fileTools.replace,
  design,
  propose,
  fileTools.search,
  fileTools.look,
  arrange,
  draw,
  upload,
  comment,
  share,
  duplicate,
  move,
  folder,
  createBoard,
  addPage,
  rename,
  archive,
  guide,
];

/** The tools a link's capabilities open: one it may not use is not listed, nor called. */
export const toolsFor = (capabilities: readonly AgentCapability[]): Tool[] =>
  TOOLS.filter((one) => one.needs === "read" || capabilities.includes(one.needs));
