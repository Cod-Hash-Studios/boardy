import { isUuid } from "@app/types";
import type { BoardDTO, PageDTO } from "@app/types/modules/boards/dto";
import { oneLine } from "./said";
import { type Api, boardAt, ToolRefusal } from "./tool";

/**
 * Pages and sections by their names, as outline lists them: an id costs an agent more to carry than
 * the name its person uses. An id is taken too, and is what tells apart two that share a name.
 */

interface Named {
  id: string;
  name: string;
}

/** The one of that name; refused, the ids said, when several have it. */
function oneNamed<T extends Named>(
  kind: string,
  name: string,
  among: readonly T[],
  /** Where the agent wrote it in its call: `place.3.into`. */
  from?: string,
): T {
  const at = from ? `${from}: ` : "";
  const exact = among.filter((one) => one.name === name);
  // Else as a line says it: an agent gives back the name it was shown.
  const found = exact.length ? exact : among.filter((one) => oneLine(one.name) === oneLine(name));
  const [first] = found;
  if (!first) {
    const names = [...new Set(among.map((one) => one.name))].slice(0, 30);
    throw new ToolRefusal(
      `${at}No ${kind} "${name}" here${names.length ? `: there is ${names.map((one) => `"${oneLine(one)}"`).join(", ")}` : ""}.`,
    );
  }
  if (found.length > 1) {
    throw new ToolRefusal(
      `${at}${found.length} ${kind}s are named "${oneLine(name)}": give the id, ${found.map((one) => one.id).join(" or ")}.`,
    );
  }
  return first;
}

export const sectionsOf = (page: PageDTO) => page.nodes.filter((node) => node.kind !== "object");

/** A section of a page read already, by its name or its id; one the call itself draws comes first. */
export function sectionOn(
  page: PageDTO,
  value: string,
  from: string,
  drawn: readonly Named[] = [],
): string {
  if (isUuid(value)) return value;
  const own = drawn.filter(({ name }) => name === value);
  return oneNamed("section", value, own.length ? own : sectionsOf(page), from).id;
}

/** A board's pages and sections, each read once however many a call names. */
export class Names {
  readonly #api: Api;
  readonly #board: string | undefined;
  #detail: Promise<BoardDTO> | undefined;
  readonly #pages = new Map<string, Promise<PageDTO>>();

  constructor(api: Api, board: string | undefined) {
    this.#api = api;
    this.#board = board;
  }

  #read(): Promise<BoardDTO> {
    if (!this.#board)
      throw new ToolRefusal("A page's name is read on its board: give `board` too, or its id.");
    this.#detail ??= this.#api.get<BoardDTO>(boardAt(this.#board));
    return this.#detail;
  }

  async page(value: string): Promise<string> {
    return isUuid(value) ? value : oneNamed("page", value, (await this.#read()).pages).id;
  }

  #held(pageId: string): Promise<PageDTO> {
    const held = this.#pages.get(pageId) ?? this.#api.get<PageDTO>(`/api/v1/pages/${pageId}`);
    this.#pages.set(pageId, held);
    return held;
  }

  /** A page, by its id. */
  onPage(pageId: string): Promise<PageDTO> {
    return this.#held(pageId);
  }

  /** The board's pages, but one. */
  async pagesBut(pageId: string): Promise<PageDTO[]> {
    const others = (await this.#read()).pages.filter((one) => one.id !== pageId);
    return Promise.all(others.map((one) => this.#held(one.id)));
  }

  /** On the page given, else on every page of the board; its page is said for one found by name. */
  async section(value: string, page?: string): Promise<{ id: string; page: string | undefined }> {
    if (isUuid(value)) return { id: value, page };
    const ids = page ? [page] : (await this.#read()).pages.map((one) => one.id);
    const pages = await Promise.all(ids.map((id) => this.#held(id)));
    const among = pages.flatMap((one) =>
      sectionsOf(one).map(({ id, name }) => ({ id, name, page: one.id })),
    );
    return oneNamed("section", value, among);
  }
}
