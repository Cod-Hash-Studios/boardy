import type { ContentChange, LayoutChange } from "@app/types/modules/proposals/dto";
import { ID_ATTRIBUTE, UNSHOWN } from "../screens";

/**
 * A proposal put on a screen's file (`docs/decisions/0035`): its layout, then its words and images,
 * then its mood. Pure: what is stored, shown and kept is what this answers.
 */

export interface Difference {
  layout: readonly Pick<LayoutChange, "id" | "html">[];
  content: readonly Pick<ContentChange, "id" | "text" | "src">[];
  mood: Readonly<Record<string, string>>;
}

export interface Applied {
  html: string;
  /** The ids of the elements it names and could not change: nothing is left out in silence. */
  lost: string[];
}

const SOURCED = new Set("img video audio source iframe input embed".split(" "));

interface Named {
  tag: string;
  /**
   * The nearest named element around it, which has its own: a list of them all on each would weigh
   * the square of a file nested to be slow.
   */
  around: { id: string; named: Named } | null;
  /** It holds other elements: its words are theirs. */
  rich: boolean;
  /**
   * Closed by its own tag, or holding nothing: one left open would take with it what follows, up to
   * the end of what holds it.
   */
  closed: boolean;
  /** It may hold words. */
  holds: boolean;
}

/** Whether an element stands in one whose id `is` takes. */
export function within(element: Named, is: (id: string) => boolean): boolean {
  for (let { around } = element; around; around = around.named.around)
    if (is(around.id)) return true;
  return false;
}

/** Each id a file bears, the first element to bear it, and whether its body closes. */
export function survey(html: string): { named: Map<string, Named>; bodyCloses: boolean } {
  const named = new Map<string, Named>();
  /** The elements open, each with the nearest named one, itself included. */
  const open: { mine: Named; nearest: Named["around"] }[] = [];
  let bodyCloses = false;
  new HTMLRewriter()
    .on("*", {
      element(element) {
        const holds = element.canHaveContent && !element.selfClosing;
        const id = element.getAttribute(ID_ATTRIBUTE);
        const parent = open.at(-1);
        if (parent) parent.mine.rich = true;
        const mine: Named = {
          tag: element.tagName,
          around: parent?.nearest ?? null,
          rich: false,
          closed: !holds,
          holds,
        };
        const first = id !== null && !named.has(id) && !UNSHOWN.has(mine.tag);
        if (first) named.set(id, mine);
        if (!holds) return;
        open.push({ mine, nearest: first ? { id, named: mine } : mine.around });
        element.onEndTag((end) => {
          open.pop();
          mine.closed = end.name.toLowerCase() === mine.tag;
          if (mine.tag === "body") bodyCloses = mine.closed;
        });
      },
    })
    .transform(html);
  return { named, bodyCloses };
}

/** The file with `change` called on the first element to bear each id of `ids`. */
function changed(
  html: string,
  ids: ReadonlySet<string>,
  change: (element: HTMLRewriterTypes.Element, id: string) => void,
): string {
  const left = new Set(ids);
  return left.size === 0
    ? html
    : new HTMLRewriter()
        .on(`[${ID_ATTRIBUTE}]`, {
          element(element) {
            const id = element.getAttribute(ID_ATTRIBUTE);
            if (id === null || UNSHOWN.has(element.tagName) || !left.delete(id)) return;
            change(element, id);
          },
        })
        .transform(html);
}

const MOOD = "data-cb-mood";
const declared = (mood: Readonly<Record<string, string>>) =>
  `:root{${Object.entries(mood)
    .map(([name, value]) => `${name}:${value};`)
    .join("")}}`;

/** The variables a block of ours gives, `null` for one written otherwise since. */
function moodIn(css: string): Record<string, string> | null {
  const mood = Object.fromEntries(
    css
      .slice(":root{".length, -1)
      .split(";")
      .slice(0, -1)
      .map((one): [string, string] => {
        const at = one.indexOf(":");
        return [one.slice(0, at), one.slice(at + 1)];
      }),
  );
  return declared(mood) === css ? mood : null;
}

/** The file with its mood said last, over what its sheets say: one block, a former one's kept in it. */
function withMood(html: string, mood: Readonly<Record<string, string>>): string {
  if (Object.keys(mood).length === 0) return html;
  const blocks: string[] = [];
  new HTMLRewriter()
    .on(`style[${MOOD}]`, {
      element: () => void blocks.push(""),
      text(chunk) {
        blocks.push(`${blocks.pop() ?? ""}${chunk.text}`);
      },
    })
    .transform(html);
  const former = blocks.map(moodIn);
  let at = 0;
  const bare = new HTMLRewriter()
    .on(`style[${MOOD}]`, {
      element(element) {
        if (former[at++]) element.remove();
      },
    })
    .transform(html);
  const all = Object.assign({}, ...former.map((one) => one ?? {}), mood);
  const block = `<style ${MOOD}>${declared(all)}</style>`;
  if (!survey(bare).bodyCloses) return `${bare}${block}`;
  return new HTMLRewriter()
    .on("body", { element: (body) => void body.append(block, { html: true }) })
    .transform(bare);
}

export function applied(html: string, { layout, content, mood }: Difference): Applied {
  const lost = new Set<string>();
  const replaced = new Map(layout.map((one) => [one.id, one.html]));
  const before = replaced.size > 0 ? survey(html).named : new Map<string, Named>();
  for (const id of [...replaced.keys()]) {
    const element = before.get(id);
    if (element?.closed && !within(element, (one) => replaced.has(one))) continue;
    lost.add(id);
  }
  for (const id of lost) replaced.delete(id);
  const laid = changed(html, new Set(replaced.keys()), (element, id) => {
    element.replace(replaced.get(id) ?? "", { html: true });
  });

  const said = new Map(content.map((one) => [one.id, one]));
  const now = said.size > 0 ? survey(laid).named : new Map<string, Named>();
  for (const [id, { text }] of [...said]) {
    const element = now.get(id);
    const takes =
      text === undefined
        ? element && SOURCED.has(element.tag)
        : element?.closed && element.holds && !element.rich;
    if (takes) continue;
    lost.add(id);
    said.delete(id);
  }
  const worded = changed(laid, new Set(said.keys()), (element, id) => {
    const one = said.get(id);
    if (one?.text !== undefined) element.setInnerContent(one.text, { html: false });
    if (one?.src !== undefined) element.setAttribute("src", one.src);
  });
  return { html: withMood(worded, mood), lost: [...lost] };
}

/** What a screen shows of a proposal. */
export interface Shown extends Applied {
  /** What it is put on: the screen as it is now, or its own base once an element of it is gone. */
  on: "screen" | "base";
}

/**
 * A proposal on its screen as it is now, or on its own base when the screen no longer holds an
 * element it names; `lost` then says which.
 */
export async function shownOn(
  live: string,
  base: () => Promise<string>,
  difference: Difference,
): Promise<Shown> {
  const now = applied(live, difference);
  if (now.lost.length === 0) return { ...now, on: "screen" };
  return { html: applied(await base(), difference).html, lost: now.lost, on: "base" };
}
