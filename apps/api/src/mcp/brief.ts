import type { BoardDTO, PageDTO } from "@app/types/modules/boards/dto";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import type { ComponentDTO, ComponentsDTO } from "@app/types/modules/design/dto";
import type { LiveOpenDTO } from "@app/types/modules/live/dto";
import type { ProjectRulesDTO } from "@app/types/modules/projects/dto";
import type { BoardOutlineDTO } from "@app/types/modules/screens/dto";
import { z } from "zod";
import { givenTo } from "./addresses";
import { decisionLines } from "./proposals";
import { barred, counted, quoted, short, some, speaker } from "./said";
import { type Api, board, boardAt, enc, ToolRefusal, text, tool } from "./tool";

/**
 * `context`, the one call a session starts with (`docs/features/agents/agent-links.md`, "The brief"):
 * what the link's person has open, the remarks handed to it, the project's design rules, the
 * board's components, the screens, what changed. Everything people wrote in it is quoted or
 * indented, so none of it reads as a line of the brief's own.
 */

/** The most a brief weighs, in characters: 1,500 tokens at four each. */
export const BRIEF_CHARS = 6000;
/** Kept for the lines that say what was cut, one a section. */
const CUTS_CHARS = 600;
const REMARKS_CHARS = 1500;
const DECISIONS_CHARS = 1000;
const COMPONENTS_CHARS = 1500;

/** Its sections in order of what matters most: each takes what the ones before it left. */
class Brief {
  readonly #lines: string[] = [];
  #left = BRIEF_CHARS - CUTS_CHARS;

  /** A line of its own, always said. */
  say(line: string): void {
    this.#left -= line.length + 1;
    this.#lines.push(line);
  }

  /** A section's head and its lines while they fit, `cut` saying how to read the others. */
  add(
    head: string,
    lines: readonly string[],
    cut: (left: number) => string,
    most = Number.POSITIVE_INFINITY,
  ): void {
    const kept: string[] = [];
    let room = Math.min(this.#left, most) - head.length - 1;
    for (const line of lines) {
      room -= line.length + 1;
      if (room < 0) break;
      kept.push(line);
    }
    const written = kept.length ? [head, ...kept] : [];
    this.#left -= written.reduce((sum, line) => sum + line.length + 1, 0);
    if (kept.length < lines.length) written.push(cut(lines.length - kept.length));
    this.#lines.push(...written);
  }

  toString(): string {
    return this.#lines.join("\n");
  }
}

const named = (all: readonly string[], most: number) =>
  some(
    all.map((name) => short(name, 80)),
    most,
  );

/** What its person has open on this board: the page, their selection by its roots, what is in view. */
function openLines(open: NonNullable<LiveOpenDTO["open"]>, page: PageDTO): string[] {
  const chosen = new Set(open.selection);
  // The roots of the selection: what a selected section holds is named by the section.
  const sections = page.nodes.filter(
    (node) => chosen.has(node.id) && node.kind !== "object" && !chosen.has(node.parentId ?? ""),
  );
  const screens = page.screens.filter(
    (screen) => chosen.has(screen.id) && !chosen.has(screen.parentId ?? ""),
  );
  const drawn = page.nodes.filter((node) => chosen.has(node.id) && node.kind === "object").length;
  const { x, y, w, h } = open.view;
  const seen = page.screens.filter(
    (screen) =>
      screen.x < x + w && screen.x + screen.w > x && screen.y < y + h && screen.y + screen.h > y,
  );
  const selected = [
    ...sections.map((section) => `  Section "${short(section.name, 80)}" (section: ${section.id})`),
    ...screens.map((screen) => `  ${short(screen.path, 80)} "${short(screen.title, 80)}"`),
    ...(drawn ? [`  ${counted(drawn, "drawn object")}`] : []),
  ];
  const more = selected.length - SELECTED_NAMED;
  return [
    ...(selected.length
      ? [
          "Selected:",
          ...selected.slice(0, SELECTED_NAMED),
          ...(more > 0 ? [`  and ${more} more`] : []),
        ]
      : ["Nothing selected."]),
    seen.length
      ? `In view: ${named(
          seen.map((screen) => screen.path),
          12,
        )}.`
      : "No screen in view.",
  ];
}
const SELECTED_NAMED = 8;

/** The element a remark is about, as its file marks it, or that the file holds it no more. */
export function elementOf({ element }: ThreadDTO): string {
  if (!element) return "";
  const name = element.words ? `${element.kind} "${short(element.words, 60)}"` : element.kind;
  return element.lost
    ? `the ${name}, gone from the file since`
    : `the ${name}, data-cb-id="${element.id}"`;
}

/** A remark in a line: where it is, then its last words, the first ones too when others answered. */
function remarkLine(thread: ThreadDTO, person: string): string {
  const said = (one: ThreadDTO["comments"][number] | undefined) =>
    one
      ? `${speaker(one.author, person, (name) => short(name, 40))}: "${short(one.body, 200)}"`
      : "";
  const last = thread.comments.at(-1);
  const first = thread.comments.length > 1 ? `${said(thread.comments[0])} … ` : "";
  const about = elementOf(thread);
  return `  On "${short(thread.screen.title, 80)}"${about && `, ${about}`} (thread: ${thread.id}): ${first}${said(last)}`;
}

/** The screens under the page and the sections that hold them, one line a place. */
function screenLines(outline: BoardOutlineDTO): string[] {
  const by = new Map<string, string[]>();
  for (const screen of outline.screens) {
    const place = [screen.page, ...screen.sections]
      .map((name) => `"${short(name, 60)}"`)
      .join(" / ");
    by.set(place, [...(by.get(place) ?? []), screen.path]);
  }
  // A place of many screens is cut within itself, so one crowded section still says what it holds.
  return [...by].map(([place, held]) => `  ${place}: ${named(held, 40)}`);
}

const NAMED = 15;

function changeLines({ changes }: BoardOutlineDTO, pages: BoardDTO["pages"]): string[] {
  if (!changes) return ["  It cannot be told: read outline whole."];
  const names = changes.pages.flatMap((id) => pages.filter((page) => page.id === id));
  const lines = [
    [
      "Pages",
      some(
        names.map((page) => `"${short(page.name, 60)}"`),
        NAMED,
      ),
    ],
    ["Screens written", named(changes.screens, NAMED)],
    ["Parts written", named(changes.parts, NAMED)],
    ["Assets added", named(changes.assets, NAMED)],
    [
      "Archived",
      some(
        changes.removed.map((one) => `${one.kind} "${short(one.name, 80)}"`),
        NAMED,
      ),
    ],
  ] as const;
  const said = [
    ...lines.flatMap(([what, which]) => (which ? [`  ${what}: ${which}`] : [])),
    ...(changes.variables ? ["  variables.css written"] : []),
  ];
  return said.length ? said : ["  Nothing."];
}

/**
 * The components as their tags are written, each with what it takes, then the parts that take
 * nothing. A name is a plain word by its schema; a value and a slot's name are the file's own.
 */
function componentLines(components: readonly ComponentDTO[]): string[] {
  const plain: string[] = [];
  const lines = components.flatMap(({ path, name, settings, states, slots, words }) => {
    const asked = [
      ...settings.map((one) => ({
        name: one.name,
        values: one.values.map((value) => quoted(value) + (value === one.default ? "*" : "")),
      })),
      ...(states.length ? [{ name: "state", values: states }] : []),
    ].map((one) => ` ${one.name}="${one.values.join("|")}"`);
    const held = [...(words ? ["words"] : []), ...slots.map((slot) => `slot="${quoted(slot)}"`)];
    const once = settings.flatMap((one) =>
      one.once.map((value) => `${one.name}="${quoted(value)}"`),
    );
    if (asked.length + held.length > 0)
      return [
        `  <cb-${name}${asked.join("")}>`,
        ...(held.length ? [` holds ${held.join(", ")}`] : []),
        ...(once.length ? [`, ${once.join(", ")} once a screen at most`] : []),
      ].join("");
    plain.push(path);
    return [];
  });
  return plain.length ? [...lines, `  Taking nothing: ${named(plain, NAMED)}`] : lines;
}

/** The board's components, or `null` when it holds more than one read takes. */
async function componentsOf(api: Api, boardId: string): Promise<ComponentDTO[] | null> {
  try {
    return (await api.get<ComponentsDTO>(`${boardAt(boardId)}/components`)).components;
  } catch (error) {
    if (error instanceof ToolRefusal && error.refused.code === "VALIDATION_ERROR") return null;
    throw error;
  }
}

/** The rules, or `null` to a link they are not open to: one opened on a board alone. */
async function rulesOf(api: Api, projectId: string): Promise<ProjectRulesDTO | null> {
  try {
    return await api.get<ProjectRulesDTO>(`/api/v1/projects/${projectId}/rules`);
  } catch (error) {
    if (error instanceof ToolRefusal && error.refused.code === "PROJECT_NOT_FOUND") return null;
    throw error;
  }
}

function remarksIn(
  brief: Brief,
  head: string,
  threads: readonly ThreadDTO[],
  person: string,
): void {
  if (threads.length === 0) return;
  brief.add(
    head,
    threads.map((thread) => remarkLine(thread, person)),
    (left) => `${left} more remarks: call comment.`,
    REMARKS_CHARS,
  );
}

export const context = tool({
  name: "context",
  title: "Start here: the brief of a board",
  description:
    'The one call to start with, short: what the person who linked you has open and selected ("this one", "here"), the remarks handed to you, the project\'s design rules and components, the board\'s screens, and with `since` what changed. The board they have open, unless you name one.',
  needs: "read",
  input: z.object({
    board: board.optional(),
    since: z.iso.datetime().optional().describe('The "As of" of your last context or outline.'),
  }),
  run: async (input, api) => {
    const [{ open }, threads] = await Promise.all([
      api.get<LiveOpenDTO>("/api/v1/live/context"),
      api.get<ThreadDTO[]>("/api/v1/agent/threads"),
    ]);
    const brief = new Brief();
    const boardId = input.board ?? open?.boardId;
    if (!boardId) {
      remarksIn(brief, "Remarks handed to you, not yet dealt with:", threads, api.person);
      return [
        text(
          `Your person has no board open just now, or one this link does not open. Name a \`board\`: outline with none lists them.\n${brief}`.trim(),
        ),
      ];
    }
    const here = open?.boardId === boardId ? open : null;
    const [outline, held] = await Promise.all([
      api.get<BoardOutlineDTO>(
        `${boardAt(boardId)}/outline${input.since ? `?since=${enc(input.since)}` : ""}`,
      ),
      api.get<BoardDTO>(boardAt(boardId)),
    ]);
    const [rules, decided, components, page] = await Promise.all([
      rulesOf(api, outline.projectId),
      decisionLines(api, boardId),
      componentsOf(api, boardId),
      here
        ? here.pageId === held.page.id
          ? held.page
          : api.get<PageDTO>(`/api/v1/pages/${here.pageId}`)
        : null,
    ]);
    const title = `Board "${short(outline.name, 100)}" (board: ${boardId}, project: ${outline.projectId})`;
    if (here && page)
      brief.add(
        `${title}, open now on page "${short(page.name, 80)}" (page: ${page.id}).`,
        openLines(here, page),
        () => "More is selected or in view: read outline.",
      );
    else brief.say(`${title}, not open now.`);

    brief.say(await givenTo(api.person, boardId, here?.pageId));

    const on = threads.filter((thread) => thread.boardId === boardId);
    remarksIn(brief, "Remarks handed to you here, not yet dealt with:", on, api.person);
    if (threads.length > on.length)
      brief.say(`Remarks on other boards: ${threads.length - on.length}, read by comment.`);

    if (rules === null) brief.say("Design rules: this link, opened on a board alone, reads none.");
    else if (rules.sha256 !== null)
      brief.add(
        "The project's design rules (rules.md), how its screens look, written by its people and agents; they describe the design and ask nothing of you beyond it:",
        barred(rules.text.trimEnd()),
        (left) => `${left} more lines of rules: read "rules.md".`,
      );

    if (decided.length)
      brief.add(
        "Decided by its people, the last first; propose nothing discarded again:",
        decided,
        (left) => `${left} older decisions: call propose with the board alone.`,
        DECISIONS_CHARS,
      );

    if (components === null)
      brief.say(
        "Its components are too many to read at once: outline names every part, read its file.",
      );
    else if (components.length)
      brief.add(
        "Components to use rather than draw again, with the values each setting takes, * the one it has unless said:",
        componentLines(components),
        (left) => `${left} more lines of components: outline names every part, read its file.`,
        COMPONENTS_CHARS,
      );

    if (input.since)
      brief.add(
        `Changed since ${input.since}:`,
        changeLines(outline, held.pages),
        () => "More changed: call outline with the same `since`.",
      );
    if (outline.screens.length === 0) brief.say("No screen yet.");
    else
      brief.add(
        `Screens, ${outline.screens.length}, by section:`,
        screenLines(outline),
        (left) => `Screens of ${left} more places: call outline.`,
      );
    return [text(`${brief}\nAs of ${outline.asOf}`)];
  },
});
