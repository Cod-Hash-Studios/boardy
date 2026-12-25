/**
 * The addresses a page or a sheet names, found by walking its text once. A screen's HTML is 2 MB of
 * whatever its author wrote, and a pattern that skips to a tag's end (`<link[^>]*?…`) or an address's
 * (`url([^)]+…`) reads the rest of the file again at each opening left unclosed: minutes of a
 * process every organization shares. Here each search starts where the last one ended.
 */

/** An address in a text: its own characters from `from` to `to`, in what `start` to `end` holds. */
export interface Span {
  start: number;
  from: number;
  to: number;
  end: number;
}

export type Finder = (text: string) => Iterable<Span>;

/** Where `mark` next stands, asked with places that only grow: the text is read once for all of them. */
function nextOf(text: string, mark: string): (from: number) => number {
  let at = -1;
  return (from) => {
    if (at < from) {
      const found = text.indexOf(mark, from);
      at = found === -1 ? text.length : found;
    }
    return at;
  };
}

interface Sought {
  /** The tag's opening, `g`: `<link\b`. */
  tag: RegExp;
  /** The attribute up to its opening quote, `g`: `\bhref\s*=\s*["']`. */
  head: RegExp;
  /** How its value starts, `y`: any when absent. */
  value?: RegExp;
  /** The value ends at the quote that opened it, not at either. */
  paired?: boolean;
  /** The span ends with the tag, which must close, not with the value. */
  whole?: boolean;
}

/** The first such attribute of each such tag, its value never empty. */
export function attributeOf(attribute: Sought): Finder {
  return function* (text) {
    const tag = new RegExp(attribute.tag);
    const closing = nextOf(text, ">");
    for (let opened = tag.exec(text); opened; opened = tag.exec(text)) {
      const start = opened.index;
      const close = closing(start);
      const inside = text.slice(start, close);
      const head = new RegExp(attribute.head);
      let found: Span | null = null;
      while (!found && head.test(inside)) {
        const from = start + head.lastIndex;
        const to = quoteAfter(text, from);
        // No quote left: neither this attribute nor any after it closes.
        if (to === -1) return;
        if (to === from) continue;
        if (attribute.paired && text[to] !== text[from - 1]) continue;
        if (attribute.value && !startsWith(text, attribute.value, from)) continue;
        found = { start, from, to, end: to + 1 };
      }
      if (found && attribute.whole) {
        found.end = closing(found.end) + 1;
        if (found.end > text.length) return;
      }
      if (found) yield found;
      // A tag without it has none from any opening before its end either.
      tag.lastIndex = found ? found.end : Math.max(close, tag.lastIndex);
    }
  };
}

function quoteAfter(text: string, from: number): number {
  const quote = /["']/g;
  quote.lastIndex = from;
  return quote.exec(text)?.index ?? -1;
}

function startsWith(text: string, pattern: RegExp, at: number): boolean {
  const sticky = new RegExp(pattern);
  sticky.lastIndex = at;
  return sticky.test(text);
}

/** Each `url(…)`, quoted or not. */
export const cssUrls: Finder = function* (text) {
  const opening = /url\(\s*["']?/gi;
  const delimiter = /["')]/g;
  const tail = /["']?\s*\)/y;
  // The delimiter an address stops at, and where its `url()` closes after it: kept for the next
  // opening, which the same one may stop.
  let stop = -1;
  let end = -1;
  for (let opened = opening.exec(text); opened; opened = opening.exec(text)) {
    const from = opening.lastIndex;
    if (stop < from) {
      delimiter.lastIndex = from;
      const found = delimiter.exec(text);
      if (!found) return;
      stop = found.index;
      tail.lastIndex = stop;
      end = tail.test(text) ? tail.lastIndex : -1;
    }
    if (stop === from || end === -1) continue;
    yield { start: opened.index, from, to: stop, end };
    opening.lastIndex = end;
  }
};

/** Each match of a pattern whose first group, never empty, is the address: one that reads the text once. */
export function patternOf(pattern: RegExp): Finder {
  return function* (text) {
    for (const match of text.matchAll(pattern)) {
      const address = match[1] ?? "";
      const end = match.index + match[0].length;
      // Only a quote follows the address.
      const from = match.index + match[0].lastIndexOf(address);
      yield { start: match.index, from, to: from + address.length, end };
    }
  };
}

/** A text with the part each span covers, all in order and none over another, replaced. */
export function replaced<S extends { start: number; end: number }>(
  text: string,
  spans: Iterable<S>,
  by: (span: S) => string,
): string {
  let out = "";
  let at = 0;
  for (const span of spans) {
    out += text.slice(at, span.start) + by(span);
    at = span.end;
  }
  return out + text.slice(at);
}

interface Attribute {
  name: string;
  /** As written, its entities included; empty for a name alone. */
  value: string;
  /** Where the value starts. */
  at: number;
  /** The attribute whole, the space before it included. */
  start: number;
  end: number;
}

export interface Tag {
  name: string;
  at: number;
  /** Where its opening ends, past the `>`. */
  end: number;
  attributes: Attribute[];
  /** The tag that closes it; `null` for one that holds nothing, or that nothing of its own closes. */
  closing: { at: number; end: number } | null;
  /** Written `<a/>`. */
  alone: boolean;
  /** A `<style>`'s own text. */
  raw?: string;
}

/** Elements whose content is text to a browser, never tags. */
const RAW = new Set(["script", "style", "textarea", "title", "xmp", "noembed", "noframes"]);
/** Elements that hold nothing, and are closed by nothing. */
const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));

/** A tag that closes the last one of its name, wherever that one is. */
interface Closing {
  closes: string;
  at: number;
  end: number;
}

/** The tags a file opens, in order, each with the one that closes it; the text is read once. */
export function tagsOf(html: string): Tag[] {
  const found: Tag[] = [];
  const open: Tag[] = [];
  const opened = new Map<string, number>();
  const count = (name: string, by: number) => opened.set(name, (opened.get(name) ?? 0) + by);
  const close = ({ closes: name, at, end }: Closing) => {
    // Closed by none, it closes nothing; else what was left open inside is closed with it.
    if (!opened.get(name)) return;
    for (let last = open.pop(); last; last = open.pop()) {
      count(last.name, -1);
      if (last.name !== name) continue;
      last.closing = { at, end };
      return;
    }
  };
  for (const mark of marksOf(html)) {
    if ("closes" in mark) {
      close(mark);
      continue;
    }
    found.push(mark);
    if (RAW.has(mark.name) || VOID.has(mark.name) || mark.alone) continue;
    open.push(mark);
    count(mark.name, 1);
  }
  return found;
}

/**
 * What a file opens and closes, as it is read and none of it kept: a page with its parts is 8 MB,
 * whose tags alone would pass what the process may hold. A tag's `closing` is told of a raw one only.
 */
export function* marksOf(html: string): Generator<Tag | Closing> {
  const naming = /[a-z][^\s/>]*/iy;
  let i = 0;
  while (i < html.length) {
    const at = html.indexOf("<", i);
    if (at === -1) break;
    if (html.startsWith("<!--", at)) {
      const end = html.indexOf("-->", at + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    const closes = html[at + 1] === "/";
    naming.lastIndex = at + (closes ? 2 : 1);
    const named = naming.exec(html)?.[0];
    if (!named) {
      i = at + 1;
      continue;
    }
    const name = named.toLowerCase();
    if (closes) {
      const end = html.indexOf(">", at) + 1;
      if (end === 0) break;
      yield { closes: name, at, end };
      i = end;
      continue;
    }
    const read = attributesFrom(html, at + 1 + named.length);
    if (!read) break;
    const { attributes, end: past } = read;
    // An address with no quotes may end by the same bar.
    const alone = html[past - 2] === "/" && (attributes.at(-1)?.end ?? 0) < past - 1;
    const tag: Tag = { name, at, end: past, attributes, closing: null, alone };
    i = past;
    if (RAW.has(name)) {
      const closing = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      closing.lastIndex = i;
      const end = closing.exec(html)?.index ?? html.length;
      if (name === "style") tag.raw = html.slice(i, end);
      const after = html.indexOf(">", end) + 1;
      if (after > 0) tag.closing = { at: end, end: after };
      i = end;
    }
    yield tag;
  }
}

/** A tag's attributes from after its name, and where it ends; `null` for one never closed. */
function attributesFrom(
  html: string,
  from: number,
): { attributes: Attribute[]; end: number } | null {
  const attributes: Attribute[] = [];
  const part = /[\s/]*(?:(>)|([^\s/>=]+|=)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?)/dy;
  // A quote nothing closes takes in the rest of the file: a browser drops the tag with it.
  const unclosed = /\s*=\s*["']/y;
  part.lastIndex = from;
  for (let match = part.exec(html); match; match = part.exec(html)) {
    const end = part.lastIndex;
    if (match[1]) return { attributes, end };
    const held = match.indices?.[3] ?? match.indices?.[4] ?? match.indices?.[5];
    unclosed.lastIndex = end;
    if (!held && unclosed.test(html)) return null;
    const [at, to] = held ?? [end, end];
    attributes.push({
      name: (match[2] ?? "").toLowerCase(),
      value: html.slice(at, to),
      at,
      start: match.index,
      end,
    });
  }
  return null;
}

/** Words as a page of ours writes them, in a text or an attribute. */
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
