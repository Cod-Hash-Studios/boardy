/**
 * The elements of a screen's file as its HTML writes them, read by the runtime's own rewriter: what
 * an id is kept by (`./ids.ts`) and what a person reads one by (`./names.ts`). Nothing is laid out,
 * and what a script makes is not there.
 */

export interface FileElement {
  /** Its place among the file's elements, in the order they open, as `data-cb-at` counts them. */
  at: number;
  tag: string;
  /** The place of the element that holds it; `null` at the root. */
  parent: number | null;
  attributes: ReadonlyMap<string, string>;
  /** What it says: its runs in `FileElements.runs`, from the first to before the last. */
  from: number;
  to: number;
}

/** What a file says at one place: a text, its blanks folded, or what a wordless element shows. */
interface Run {
  words: string;
  /** Written in the file as text, where another is made of attributes. */
  text: boolean;
}

export interface FileElements {
  elements: FileElement[];
  runs: Run[];
  /** Each attribute as the tags write it, one given twice to an element included: how often, and its values' signs. */
  written: Map<string, { count: number; signs: number }>;
}

/** Elements whose text the page reads rather than shows. */
const UNSAID = new Set(["script", "style", "template", "noscript", "title"]);

const CELL_ENDS = new Set(["td", "th", "tr", "tbody", "tfoot"]);
const TERM_ENDS = new Set(["dt", "dd"]);

/** The elements HTML closes by itself, each with those that close it as they open. */
const CLOSED_BY: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["li", new Set(["li"])],
  ["option", new Set(["option", "optgroup"])],
  ["dt", TERM_ENDS],
  ["dd", TERM_ENDS],
  ["tr", new Set(["tr", "tbody", "tfoot"])],
  ["td", CELL_ENDS],
  ["th", CELL_ENDS],
  [
    "p",
    new Set(
      "address article aside blockquote div dl fieldset footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul".split(
        " ",
      ),
    ),
  ],
]);

/** Elements shown by what their attributes name, and those attributes. */
const WORDLESS = new Set(
  "img input textarea select video audio source iframe path polygon polyline use image".split(" "),
);
const SHOWING = ["aria-label", "alt", "src", "placeholder", "name", "value", "d", "points", "href"];

/**
 * As deep as a browser nests what it reads: past it an element lies beside the last one held, so a
 * file nested without end costs its size and no more.
 */
const DEEPEST = 512;

const folded = (text: string) => text.replace(/\s+/g, " ").trim();

/** How many elements each one is, itself and all it holds, by its place. */
export function sizesOf({ elements }: FileElements): number[] {
  const sizes = elements.map(() => 1);
  // An element opens after what holds it: read backwards, each is whole when it is counted.
  for (const { at, parent } of [...elements].reverse())
    if (parent !== null) sizes[parent] = (sizes[parent] ?? 0) + (sizes[at] ?? 0);
  return sizes;
}

export function elementsOf(html: string): FileElements {
  const elements: FileElement[] = [];
  const runs: Run[] = [];
  const written: FileElements["written"] = new Map();
  const open: FileElement[] = [];
  const unsaid = new Set<FileElement | undefined>();
  let text = "";
  const say = () => {
    const words = folded(text);
    text = "";
    if (words && !unsaid.has(open.at(-1))) runs.push({ words, text: true });
  };
  // An element left unclosed inside is closed with it, as a browser closes it.
  const close = (element: FileElement) => {
    const depth = open.lastIndexOf(element);
    if (depth === -1) return;
    say();
    for (const one of open.splice(depth)) one.to = runs.length;
  };
  new HTMLRewriter()
    .on("*", {
      element(element) {
        say();
        for (let last = open.at(-1); last; last = open.at(-1)) {
          if (!CLOSED_BY.get(last.tag)?.has(element.tagName)) break;
          close(last);
        }
        const holder = open.at(-1);
        const attributes = new Map<string, string>();
        for (const [given, value] of element.attributes) {
          const name = given.toLowerCase();
          attributes.set(name, value);
          const one = written.get(name) ?? { count: 0, signs: 0 };
          written.set(name, { count: one.count + 1, signs: one.signs + value.length });
        }
        const mine: FileElement = {
          at: elements.length,
          tag: element.tagName,
          parent: holder?.at ?? null,
          attributes,
          from: runs.length,
          to: runs.length,
        };
        elements.push(mine);
        if (WORDLESS.has(mine.tag)) {
          const shown = SHOWING.flatMap((name) => {
            const value = folded(attributes.get(name) ?? "");
            return value ? [`${name}=${value}`] : [];
          });
          if (shown.length > 0) runs.push({ words: shown.join(" "), text: false });
        }
        mine.to = runs.length;
        if (!element.canHaveContent || element.selfClosing) return;
        if (open.length === DEEPEST) return;
        if (UNSAID.has(mine.tag) || unsaid.has(holder)) unsaid.add(mine);
        open.push(mine);
        element.onEndTag(() => close(mine));
      },
    })
    .onDocument({
      text(chunk) {
        text += chunk.text;
      },
    })
    .transform(html);
  say();
  const [first] = open;
  if (first) close(first);
  return { elements, runs, written };
}
