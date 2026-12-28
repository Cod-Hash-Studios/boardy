import type {
  BoardNodeDTO,
  PageDTO,
  ScreenPlaceDTO,
  SentThingsDTO,
} from "@app/types/modules/boards/dto";
import type { SendThingsInput } from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import type { BoardOutlineDTO, ScreenDTO } from "@app/types/modules/screens/dto";
import { z } from "zod";
import { extentOf } from "../modules/boards";
import { heightOnceDrawn } from "./files";
import { Names, sectionOn, sectionsOf } from "./names";
import { counted, oneLine, some } from "./said";
import { type Api, board, boardAt, nameOrId, round, ToolRefusal, text, tool } from "./tool";

/** The zones and sections of a page with every one they hold, at any depth. */
export function withHeld(page: PageDTO, ids: readonly string[]): ReadonlySet<string> {
  const held = new Set(ids);
  for (let size = 0; size !== held.size; ) {
    size = held.size;
    for (const node of sectionsOf(page))
      if (node.parentId && held.has(node.parentId)) held.add(node.id);
  }
  return held;
}

const boxOf = (node: BoardNodeDTO) =>
  extentOf({ ...node, object: node.object as Parameters<typeof extentOf>[0]["object"] });

/**
 * The drawings that lie in a section moved and do not follow it, another section that stays holding
 * them: nothing on the page tells them apart from the rest, so the answer names them.
 */
export function stayedBehind(
  page: PageDTO,
  sections: readonly string[],
  drawings: readonly string[] = [],
): string {
  const moved = withHeld(page, sections);
  const frames = sectionsOf(page).filter((node) => moved.has(node.id));
  const left = page.nodes.filter((node) => {
    if (node.kind !== "object" || node.parentId === null) return false;
    if (moved.has(node.parentId) || drawings.includes(node.id)) return false;
    const box = boxOf(node);
    return frames.some(
      ({ x, y, w, h }) =>
        box.left >= x && box.top >= y && box.right <= x + w && box.bottom <= y + h,
    );
  });
  if (left.length === 0) return "";
  const named = new Map(page.nodes.map((node) => [node.id, node.name]));
  const holders = [...new Set(left.map((node) => named.get(node.parentId ?? "") ?? ""))];
  return `Left where they were: ${counted(left.length, "drawing")} lying in what moved but held by ${some(
    holders.map((name) => `"${oneLine(name)}"`),
    5,
  )}: ${some(
    left.map((node) => node.id),
    50,
  )}.`;
}

/** What a call sends to another page, all of it on one page now. */
interface Sent {
  screens: readonly string[];
  sections: readonly string[];
  drawings: readonly string[];
}

/** The one page that holds them all, but the one they go to, and each by its id. */
async function found(names: Names, sent: Sent, toPageId: string) {
  const pages = await names.pagesBut(toPageId);
  const named = [
    ...sent.screens.map((path) => ({
      what: `screen ${path}`,
      on: pages.flatMap((page) =>
        page.screens.flatMap(({ id, path: own }) => (own === path ? { id, page } : [])),
      ),
    })),
    ...sent.sections.map((section) => ({
      what: `section "${oneLine(section)}"`,
      on: pages.flatMap((page) =>
        sectionsOf(page).flatMap(({ id, name }) =>
          id === section || oneLine(name) === oneLine(section) ? { id, page } : [],
        ),
      ),
    })),
    ...sent.drawings.map((drawing) => ({
      what: `drawing ${drawing}`,
      on: pages.flatMap((page) =>
        page.nodes.some(({ id, kind }) => id === drawing && kind === "object")
          ? { id: drawing, page }
          : [],
      ),
    })),
  ];
  const missing = named.filter(({ on }) => on.length === 0).map(({ what }) => what);
  if (missing.length > 0) {
    throw new ToolRefusal(
      `Nothing moved: no ${some(missing, 20)} on another page of this board. Read outline again.`,
    );
  }
  const ids: string[] = [];
  const from = new Map<string, PageDTO>();
  for (const { what, on } of named) {
    const [one] = on;
    if (!one) continue;
    if (on.length > 1) {
      throw new ToolRefusal(
        `Nothing moved: ${on.length} are ${what}: give the id, ${on.map(({ id }) => id).join(" or ")}.`,
      );
    }
    ids.push(one.id);
    from.set(one.page.id, one.page);
  }
  const [page, ...others] = from.values();
  if (!page) throw new ToolRefusal("Nothing to move: give `screens`, `sections` or `drawings`.");
  if (others.length > 0) {
    throw new ToolRefusal(
      `Nothing moved: they are on several pages, ${[page, ...others].map((one) => `"${oneLine(one.name)}"`).join(", ")}. Give one page's in a call.`,
    );
  }
  return { page, ids };
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What these take on the page, together. */
export function around(
  page: PageDTO,
  taken: (thing: ScreenPlaceDTO | BoardNodeDTO) => boolean,
): Box {
  const boxes = [
    ...page.screens
      .filter(taken)
      .map(({ x, y, w, h }) => ({ left: x, top: y, right: x + w, bottom: y + h })),
    ...page.nodes.filter(taken).map(boxOf),
  ];
  return {
    left: Math.min(...boxes.map((box) => box.left)),
    top: Math.min(...boxes.map((box) => box.top)),
    right: Math.max(...boxes.map((box) => box.right)),
    bottom: Math.max(...boxes.map((box) => box.bottom)),
  };
}

const GAP = 40;

/** Under what the section holds already; its own corner when it holds nothing. */
function freeIn(page: PageDTO, holder: BoardNodeDTO): { x: number; y: number } {
  const { bottom } = around(page, (thing) => thing.parentId === holder.id);
  return { x: holder.x + GAP, y: Math.max(bottom, holder.y) + GAP };
}

async function sendAway(
  api: Api,
  names: Names,
  sent: Sent,
  landing: { page: string; into?: string; x?: number; y?: number },
): Promise<string> {
  const toPageId = await names.page(landing.page);
  const { page, ids } = await found(names, sent, toPageId);
  const there = landing.into === undefined ? undefined : await names.onPage(toPageId);
  const parentId = there ? sectionOn(there, landing.into as string, "into") : null;
  const holder = there?.nodes.find((node) => node.id === parentId);
  const box = around(page, ({ id }) => ids.includes(id));
  // Where it was on its page, or in the section named: never far from the frame that takes it.
  const free = there && holder ? freeIn(there, holder) : { x: box.left, y: box.top };
  const [dx, dy] = [(landing.x ?? free.x) - box.left, (landing.y ?? free.y) - box.top];
  const places = new Map([...page.screens, ...page.nodes].map((one) => [one.id, one]));
  const done = await api.send<SentThingsDTO>("POST", `/api/v1/pages/${page.id}/sent-things`, {
    toPageId,
    things: ids.map((id) => {
      const at = places.get(id) as { x: number; y: number };
      return { id, parentId, x: at.x + dx, y: at.y + dy };
    }),
    drawings: true,
    base: page.revision,
  } satisfies SendThingsInput);
  const started = page.screens.find((screen) => screen.id === done.started);
  const past =
    holder !== undefined &&
    (box.left + dx < holder.x ||
      box.top + dy < holder.y ||
      box.right + dx > holder.x + holder.w ||
      box.bottom + dy > holder.y + holder.h);
  return [
    `Moved from page "${oneLine(page.name)}" to page ${toPageId}: ${counted(done.sections, "section")}, ${counted(done.screens, "screen")}, ${counted(done.drawings, "drawing")}, from ${round(box.left + dx)},${round(box.top + dy)} to ${round(box.right + dx)},${round(box.bottom + dy)}.`,
    past ? "That is past the frame of the section that holds them: size it with arrange." : "",
    started
      ? `The prototype of "${oneLine(page.name)}" started at ${started.path}: it starts at another screen now.`
      : "",
    stayedBehind(page, ids, ids),
  ]
    .filter(Boolean)
    .join("\n");
}

const most = z.array(z.string().min(1).max(200)).max(BOARD_LIMITS.changesPerBatch);

export const move = tool({
  name: "move",
  title: "Rename or size a screen, move things to another page",
  description:
    "Gives the screen at `path` another title, path (its file's name), height or page, or makes its page's prototype start at it. Links to its old name are not rewritten: replace them. Or sends many things of one page to another, all or none: `screens` by path, `sections` with all they hold, `drawings` by id; places, comments and history stay.",
  needs: "arrange",
  input: z.object({
    board,
    path: z.string().min(1).max(200).optional().describe("The screen's path now."),
    to: z.string().min(1).max(200).optional().describe("Its new path, like panier.html."),
    title: z.string().min(1).max(100).optional(),
    h: z
      .number()
      .optional()
      .describe("Its height; a taller content keeps its own, and the answer says the gap."),
    start: z.boolean().optional().describe("The prototype starts at it."),
    page: nameOrId.optional().describe("The page they go to, by name or id."),
    screens: most.optional(),
    sections: most.optional().describe("Names or ids."),
    drawings: z.array(z.uuid()).max(BOARD_LIMITS.changesPerBatch).optional(),
    into: nameOrId.optional().describe("The section of `page` that takes them; none, the page."),
    x: z
      .number()
      .optional()
      .describe("Where their top left lands; without, where it was, or free room in `into`."),
    y: z.number().optional(),
  }),
  run: async (input, api) => {
    const { path, page, into, x, y } = input;
    const changes = [input.to, input.title, input.h, input.start].some((one) => one !== undefined);
    const { screens = [], sections = [], drawings = [] } = input;
    const many = [screens, sections, drawings].some((list) => list.length > 0);
    const placed = [into, x, y].some((one) => one !== undefined);
    if (page === undefined && (many || placed)) {
      throw new ToolRefusal(
        "Give the `page` they go to; on the page they are on, arrange places them.",
      );
    }
    if (path === undefined && (changes || !many)) {
      throw new ToolRefusal(
        changes
          ? "Give the `path` of the screen to rename, size or start at."
          : "Nothing to do: give a `path`, or `screens`, `sections` or `drawings` with the `page` they go to.",
      );
    }
    if (path !== undefined && !changes && page === undefined)
      throw new ToolRefusal("Nothing to do: give `to`, `page`, `title`, `h` or `start`.");
    // Each call is one write, so it is done or it is not.
    if (changes && (many || placed))
      throw new ToolRefusal("Rename, size or start at a screen in a call of its own.");
    const names = new Names(api, input.board);
    if (path !== undefined && changes) return [text(await changeOne(api, names, path, input))];
    const paths = [...new Set([...(path === undefined ? [] : [path]), ...screens])];
    const sent = { screens: paths, sections, drawings };
    return [text(await sendAway(api, names, sent, { page: page ?? "", into, x, y }))];
  },
});

/** One screen's title, path, height or page, or the start of its page's prototype. */
async function changeOne(
  api: Api,
  names: Names,
  path: string,
  input: {
    board: string;
    to?: string;
    title?: string;
    h?: number;
    start?: boolean;
    page?: string;
  },
): Promise<string> {
  const outline = await api.get<BoardOutlineDTO>(`${boardAt(input.board)}/outline`);
  const found = outline.screens.find((screen) => screen.path === path);
  if (!found) throw new ToolRefusal(`No screen at ${path} on this board: read outline again.`);
  const screen = await api.get<ScreenDTO>(`/api/v1/screens/${found.id}`);
  const changed = await api.send<ScreenDTO>(
    "PATCH",
    `/api/v1/screens/${found.id}`,
    {
      title: input.title,
      h: input.h,
      starts: input.start,
      ...(input.to === undefined ? {} : { path: input.to }),
      ...(input.page === undefined ? {} : { pageId: await names.page(input.page) }),
    },
    { revision: screen.revision },
  );
  const sized = input.h === undefined ? "" : ` ${await heightOnceDrawn(api, input.board, changed)}`;
  return `Done: ${changed.path} "${oneLine(changed.title)}" on page ${changed.pageId}, at ${round(changed.x)},${round(changed.y)}.${sized}`;
}
