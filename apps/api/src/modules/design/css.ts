import { tagsOf } from "../screens";

/**
 * Where a file writes its style: its `<style>` blocks, its `style` attributes and an SVG's own
 * (`fill`, `stroke`), each declaration with its place in the text, so one value is changed and
 * every other byte kept. A script's text is never read. Each scan passes once over the text: a file
 * is untrusted, and one written to be slow must not hold the API.
 */

export interface Declaration {
  property: string;
  value: string;
  /** Where the value starts in the file. */
  at: number;
  /** What holds it, the outermost first: `@media (…)`, `.card`; one list for a block. Empty for an attribute's. */
  within: readonly string[];
}

/** What a sheet's braces and semicolons count for nothing in: a string, which its line ends, an address, a comment. */
const OPAQUE =
  /"(?:[^"\\\n]+|\\.)*["\n]?|'(?:[^'\\\n]+|\\.)*['\n]?|url\(\s*[^\s"')][^)]*(?:\)|$)|\/\*.*?(?:\*\/|$)/gis;

/** How deep a block is read: no one writes deeper, and what stands there is left out. */
const DEEPEST = 32;
const NOWHERE: readonly string[] = [];

/** What a declaration is called: a file read name by name says those a sheet of ours would not hold. */
const NAME = /^-{0,2}[a-z_][\w-]*$/i;

/** The declarations of a sheet; `inline` for an attribute's, which no block opens. */
export function declarationsIn(
  sheet: string,
  offset = 0,
  inline = false,
  name = NAME,
): Declaration[] {
  const found: Declaration[] = [];
  /** The blocks open, each the list of those it stands in; `null` for one too deep. */
  const blocks: (readonly string[] | null)[] = [];
  let from = 0;
  let parens = 0;
  // Each blanked at its length, so every place holds: a comment is never read, a string is no structure.
  const css = sheet.replace(OPAQUE, (one) => (one.startsWith("/*") ? " ".repeat(one.length) : one));
  const code = css.replace(OPAQUE, (one) => " ".repeat(one.length));
  const close = (end: number) => {
    const text = css.slice(from, end);
    const colon = text.indexOf(":");
    const within = blocks.length === 0 ? NOWHERE : blocks.at(-1);
    if (colon === -1 || !within || (within.length === 0 && !inline)) return;
    const property = text.slice(0, colon).trim();
    const value = text.slice(colon + 1);
    const lead = value.length - value.trimStart().length;
    if (!name.test(property) || value.trim() === "") return;
    found.push({
      // A custom property's name holds its case.
      property: property.startsWith("--") ? property : property.toLowerCase(),
      value: value.trim(),
      at: offset + from + colon + 1 + lead,
      within,
    });
  };
  for (let i = 0; i < code.length; i++) {
    const char = code[i];
    if (char === "(") parens++;
    else if (char === ")") parens = Math.max(0, parens - 1);
    else if (parens > 0) continue;
    else if (char === "{") {
      const holder = blocks.length < DEEPEST ? (blocks.at(-1) ?? NOWHERE) : null;
      blocks.push(holder && [...holder, css.slice(from, i).trim()]);
      from = i + 1;
    } else if (char === ";" || char === "}") {
      close(i);
      if (char === "}") blocks.pop();
      from = i + 1;
    }
  }
  if (inline) close(css.length);
  return found;
}

/** An SVG's attributes a browser reads as declarations. */
const PRESENTATION = new Set(["fill", "stroke", "stop-color", "flood-color", "color"]);

/** Those whose `color` is the page's old way of saying one, or an icon's: no declaration. */
const PLAIN = new Set(["font", "basefont", "hr", "link"]);

/** Every declaration of a screen or a part, in the order written. */
export function declarationsOf(html: string): Declaration[] {
  return tagsOf(html).flatMap((tag) => [
    ...tag.attributes.flatMap((one) =>
      one.name === "style"
        ? declarationsIn(one.value, one.at, true)
        : PRESENTATION.has(one.name) && !PLAIN.has(tag.name)
          ? [{ property: one.name, value: one.value, at: one.at, within: NOWHERE }]
          : [],
    ),
    ...(tag.raw === undefined ? [] : declarationsIn(tag.raw, tag.end)),
  ]);
}

/** The custom properties a text names, read once however many are looked for. */
export const namedIn = (text: string) =>
  new Set([...text.matchAll(/(?<![\w-])--[\w-]+/g)].map(([name]) => name));
