import type { ElementNameDTO } from "@app/types/modules/screens/dto";
import type { ElementKind } from "@app/types/modules/screens/enums";
import { type FileElement, type FileElements, sizesOf } from "./elements";
import { NAME_ATTRIBUTE } from "./layers";

/** An element named as a person would: what it is to them, and its own words, never its tag. */

const KIND_OF: ReadonlyMap<string, ElementKind> = new Map([
  ["a", "link"],
  ["button", "button"],
  ["summary", "button"],
  ["h1", "title"],
  ["h2", "title"],
  ["h3", "title"],
  ["h4", "title"],
  ["h5", "title"],
  ["h6", "title"],
  ["img", "image"],
  ["picture", "image"],
  ["svg", "image"],
  ["canvas", "image"],
  ["video", "video"],
  ["iframe", "video"],
  ["audio", "video"],
  ["input", "field"],
  ["textarea", "field"],
  ["select", "field"],
  ["ul", "list"],
  ["ol", "list"],
  ["dl", "list"],
  ["li", "item"],
  ["table", "table"],
  ["tr", "item"],
  ["nav", "navigation"],
  ["header", "header"],
  ["footer", "footer"],
  ["form", "form"],
  ["section", "section"],
  ["article", "section"],
  ["aside", "section"],
  ["boardy-part", "part"],
]);

const ROLES: ReadonlyMap<string, ElementKind> = new Map([
  ["button", "button"],
  ["link", "link"],
  ["heading", "title"],
  ["img", "image"],
  ["list", "list"],
  ["listitem", "item"],
  ["navigation", "navigation"],
]);

const PRESSED = new Set(["submit", "button", "reset"]);
/** Kinds that say all they hold; any other is known by its title, or by the first thing it says. */
const SAID_WHOLE = new Set<ElementKind>(["button", "link", "title", "text", "field"]);

export const saidWhole = (kind: ElementKind) => SAID_WHOLE.has(kind);

const NAME_LENGTH = 60;
/** The letters a name is read from: an entity takes ten at most to write one. */
const READ_LENGTH = NAME_LENGTH * 12;

const ENTITIES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    copy: "©",
    euro: "€",
    hellip: "…",
    middot: "·",
    bull: "•",
    ndash: "–",
    mdash: "—",
    rsquo: "’",
    lsquo: "‘",
    ldquo: "“",
    rdquo: "”",
    laquo: "«",
    raquo: "»",
    larr: "←",
    rarr: "→",
    times: "×",
    eacute: "é",
    egrave: "è",
    ecirc: "ê",
    agrave: "à",
    acirc: "â",
    ccedil: "ç",
    ocirc: "ô",
    ugrave: "ù",
    icirc: "î",
    Eacute: "É",
    Agrave: "À",
  }),
);

/** A file's text as it is read, an entity it does not know, or that names no letter, left as written. */
const read = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, ten, sixteen, name) => {
    if (name) return ENTITIES.get(name) ?? whole;
    const code = ten ? Number(ten) : Number.parseInt(sixteen, 16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
      ? String.fromCodePoint(code)
      : whole;
  });

function short(text: string): string {
  const letters = [...read(text).replaceAll("\0", " ").replace(/\s+/g, " ").trim()];
  return letters.length <= NAME_LENGTH
    ? letters.join("")
    : `${letters
        .slice(0, NAME_LENGTH - 1)
        .join("")
        .trimEnd()}…`;
}

/** Whether an element holds others; they follow it, each held by it or by one after it. */
const holds = ({ elements }: FileElements, { at }: FileElement) => elements[at + 1]?.parent === at;

/** The texts an element says, as far as a name reads them. */
function textsOf({ runs }: FileElements, { from, to }: FileElement): string[] {
  const texts: string[] = [];
  let length = 0;
  for (let at = from; at < to && length < READ_LENGTH; at++) {
    const run = runs[at];
    if (!run?.text) continue;
    texts.push(run.words.slice(0, READ_LENGTH));
    length += run.words.length;
  }
  return texts;
}

/** The first title an element holds: it opens after it, and says its words before it ends. */
function titleIn(file: FileElements, { at, to }: FileElement): FileElement | null {
  const title = titlesOf(file)[at + 1];
  return title && title.from < to ? title : null;
}

/**
 * What a file says of all its elements, read once: looked for anew under each of 512 wrappers, one
 * file of 2 MB held the process for seconds.
 */
function once<T>(read: (file: FileElements) => T): (file: FileElements) => T {
  const known = new WeakMap<FileElements, { read: T }>();
  return (file) => {
    const held = known.get(file) ?? { read: read(file) };
    known.set(file, held);
    return held.read;
  };
}

/** At each place of a file, the first element from there on that `is` so. */
const nextThat = (is: (file: FileElements, one: FileElement) => boolean) =>
  once((file) => {
    const next: (FileElement | undefined)[] = new Array(file.elements.length + 1);
    for (let at = file.elements.length - 1; at >= 0; at--) {
      const one = file.elements[at];
      next[at] = one && is(file, one) ? one : next[at + 1];
    }
    return next;
  });

/** The titles that say something. */
const titlesOf = nextThat(
  (file, one) => KIND_OF.get(one.tag) === "title" && textsOf(file, one).length > 0,
);

export function kindOf(file: FileElements, element: FileElement): ElementKind {
  if (element.tag === "input" && PRESSED.has(element.attributes.get("type") ?? "")) return "button";
  const known = ROLES.get(element.attributes.get("role") ?? "") ?? KIND_OF.get(element.tag);
  if (known) return known;
  return holds(file, element) && !saysAlone(file, element) ? "block" : "text";
}

/** Whether what an element holds only dresses its own words (a bold, a line break). */
function saysAlone(file: FileElements, element: FileElement): boolean {
  if (textsOf(file, element).length === 0) return false;
  // What an element holds follows it.
  const other = othersOf(file)[element.at + 1];
  return !other || other.at >= element.at + (countsOf(file)[element.at] ?? 1);
}
const DRESSING = new Set(
  "b strong i em u s small mark sub sup br wbr span code time abbr".split(" "),
);
const othersOf = nextThat((_, one) => !DRESSING.has(one.tag));
const countsOf = once(sizesOf);

export function nameOf(file: FileElements, element: FileElement): ElementNameDTO {
  const kind = kindOf(file, element);
  const said = (name: string) => short(element.attributes.get(name) ?? "");
  const given = said(NAME_ATTRIBUTE) || said("aria-label") || said("alt");
  if (given) return { kind, words: given };
  if (kind === "field") return { kind, words: said("placeholder") || said("name") };
  if (element.tag === "input") return { kind, words: said("value") };
  if (kind === "part" || element.attributes.has("src"))
    return {
      kind,
      words: said("src")
        .replace(/^.*\//, "")
        .replace(/\.[a-z0-9]+$/i, ""),
    };
  const from = SAID_WHOLE.has(kind) ? element : (titleIn(file, element) ?? element);
  const texts = textsOf(file, from);
  return {
    kind,
    words: short(from === element && !SAID_WHOLE.has(kind) ? (texts[0] ?? "") : texts.join(" ")),
  };
}
