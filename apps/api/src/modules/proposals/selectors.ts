import { elementsOf } from "../screens";

/**
 * The places each selector finds in a file (`./write.ts`). The runtime's rewriter reads the parts of
 * one that say what an element is; what holds it (`main > p`, `main p`) is read here: the rewriter
 * tries every way up at once, and 15 letters on 30 elements hold it for seconds.
 */

/** A selector the reader does not know, which its message is. */
export class UnreadSelector extends Error {}
/** Selectors that find, or ask, more than one file is read for. */
export class PastSearch extends Error {}

interface Step {
  /** `main`, `p.a`, `[title="a, b"]`: what an element is by itself. */
  is: string;
  /** Held by the step before at once (`>`), or at any depth. */
  child: boolean;
}

/** What one request may cost, in walks from an element to the one that holds it: about a second. */
const MOST = 100_000_000;
/** An element handed over by the rewriter, in such walks, and the signs it compares in one. */
const FOUND = 10;
const SIGNS = 30;
/**
 * What the rewriter reads again for each `[…]`, `.a` and `#a` of a selector: the names of every
 * attribute, then the values of the one named, sign by sign where a text is sought within (`*=`).
 */
const LOOKED = 0.4;
const READ = { attribute: 0.2, within: 1, name: 0.05 };
/** A quoted text, an attribute's name with the first sign of what is asked of it, a class or an id. */
const READING = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\[\s*([^\s~|^$*=\]]*)\s*(\*?)|([.#])/gs;
/** A name as the file writes it: any other may be one spelled in escapes. */
const PLAIN = /^[\w:-]+$/;

/** An escape, a quoted text, a bracket, what stands between two steps or two selectors, or a sign. */
const PIECES =
  /\\[\da-f]{1,6}\s?|\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[[(]|[\])]|\s*[>,]\s*|\s+|./gisu;

/** An escape or a quoted text, which says nothing of what a selector asks. */
const SAID = /\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gs;
/**
 * `:nth-child(2)` and its kin: the rewriter counts an item its file leaves open (`<li>` with no
 * `</li>`) as holding the next, so the second it finds is not the second a person sees.
 */
const COUNTED = /:(?!not\()/i;

/** `main > p, h1` as `main` then `p` its child, and `h1`. */
function read(selector: string): Step[][] {
  const lists: Step[][] = [];
  let steps: Step[] = [];
  let step: Step = { is: "", child: false };
  let depth = 0;
  for (const [piece] of selector.trim().matchAll(PIECES)) {
    if (piece === "[" || piece === "(") depth++;
    else if (piece === "]" || piece === ")") depth--;
    const between = depth === 0 ? /^\s*([>,]?)\s*$/.exec(piece) : null;
    if (!between) {
      step.is += piece;
      continue;
    }
    steps.push(step);
    if (between[1] === ",") {
      lists.push(steps);
      steps = [];
    }
    step = { is: "", child: between[1] === ">" };
  }
  return [...lists, [...steps, step]];
}

/** How many elements each selector finds, and the place of the first. */
export function placesIn(
  html: string,
  selectors: readonly string[],
): Map<string, { count: number; first: number }> {
  let left = MOST;
  const spend = (walks: number) => {
    left -= walks;
    if (left < 0) throw new PastSearch();
  };
  const { elements, written } = elementsOf(html);
  const given = [...written.values()].reduce((sum, { count }) => sum + count, 0);
  const signsOf = (name: string) =>
    PLAIN.test(name) ? (written.get(name.toLowerCase())?.signs ?? 0) : html.length;
  const readingOf = ([, attribute, within, sign]: RegExpExecArray) => {
    if (attribute !== undefined)
      return LOOKED * given + (within ? READ.within : READ.attribute) * signsOf(attribute);
    return sign ? LOOKED * given + READ.name * signsOf(sign === "." ? "class" : "id") : 0;
  };
  const asked = new Map(
    selectors.map((selector) => {
      if (COUNTED.test(selector.replace(SAID, ""))) throw new UnreadSelector(selector);
      return [selector, read(selector)];
    }),
  );
  const found = new Map<string, number[]>();
  const rewriter = new HTMLRewriter();
  let place = -1;
  rewriter.on("*", { element: () => void place++ });
  for (const [selector, lists] of asked)
    for (const { is } of lists.flat()) {
      if (found.has(is)) continue;
      const places: number[] = [];
      found.set(is, places);
      spend((is.length * elements.length) / SIGNS);
      for (const one of is.matchAll(READING)) spend(readingOf(one));
      try {
        rewriter.on(is, {
          element() {
            spend(FOUND);
            places.push(place);
          },
        });
      } catch {
        throw new UnreadSelector(selector);
      }
    }
  rewriter.transform(html);

  /** The last search whose elements each place was one of. */
  const marks = new Uint32Array(elements.length);
  let search = 0;
  const holderOf = (at: number) => elements[at]?.parent ?? null;
  const endsOf = ([first, ...others]: readonly Step[]) => {
    let held: readonly number[] = found.get(first?.is ?? "") ?? [];
    for (const { is, child } of others) {
      search++;
      for (const at of held) marks[at] = search;
      const each = found.get(is) ?? [];
      spend(held.length + each.length);
      held = each.filter((at) => {
        let up = holderOf(at);
        while (!child && up !== null && marks[up] !== search) {
          spend(1);
          up = holderOf(up);
        }
        return up !== null && marks[up] === search;
      });
    }
    return held;
  };
  return new Map(
    [...asked].map(([selector, lists]) => {
      // A list (`h1, h2`) may find one element twice.
      const seen = new Uint8Array(elements.length);
      let [count, first] = [0, -1];
      for (const steps of lists) {
        const ends = endsOf(steps);
        spend(ends.length);
        for (const at of ends) {
          if (seen[at]) continue;
          seen[at] = 1;
          count++;
          if (count === 1) first = at;
        }
      }
      return [selector, { count, first }];
    }),
  );
}
