import type { TokensChangeInput } from "@app/types/modules/design/inputs";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { AppError, issueAt } from "../../common/errors";
import { type Declaration, declarationsIn } from "./css";
import { type Edit, edited } from "./rewrite";
import {
  ALIAS,
  kindsOf,
  type SheetToken,
  sayingsOf,
  selectorsOf,
  themesOf,
  tokensOf,
  under,
} from "./tokens";

const refused = (path: (string | number)[], message: string) =>
  new AppError(message, "VALIDATION_ERROR", { issues: [issueAt("body", path, message)] });

/** The sheet is read again for each theme its tokens are written under. */
export function fewThemes(count: number): void {
  if (count > DESIGN_LIMITS.themes)
    throw new AppError(
      `Tokens are given to a sheet under ${DESIGN_LIMITS.themes} themes at most`,
      "VALIDATION_ERROR",
    );
}

/** What a theme's own blocks write of a token, `null` for the values every theme starts from. */
const written = (token: SheetToken, theme: string | null) =>
  theme === null ? token.value : under(token, theme);

/** A block's tokens, each by its last writing there, and the last of them all. */
interface Block {
  held: Map<string, Declaration>;
  last: Declaration;
}

/** The blocks that say one theme's tokens and no other's: one two share is changed for neither. */
function blocksOf(css: string, theme: string | null): Block[] {
  const blocks = new Map<string, Block>();
  const read = new Map<Declaration["within"], Block>();
  for (const one of declarationsIn(css)) {
    if (!one.property.startsWith("--")) continue;
    const themes = themesOf(one);
    if (themes.length !== 1 || themes[0] !== theme) continue;
    let block = read.get(one.within);
    if (!block) {
      // Two blocks of one selector are one: the last writing of a token holds.
      const key = one.within.join("\n");
      block = blocks.get(key) ?? { held: new Map(), last: one };
      blocks.set(key, block);
      read.set(one.within, block);
    }
    block.held.set(one.property, one);
    block.last = one;
  }
  return [...blocks.values()];
}

/** How much a rule weighs beside the others that say tokens: of two that weigh the same, the last holds. */
function weightOf(within: readonly string[], theme: string | null): number {
  const weights = selectorsOf(within).map((one) =>
    /^(?::root|html)./.test(one) ? 2 : /^(?:html|\*|:host)$/.test(one) ? 0 : 1,
  );
  return theme === null ? Math.max(...weights) : Math.min(...weights);
}

/** Where a value is written, and what its rule weighs. */
interface Place {
  at: number;
  weight: number;
}

const outweighs = (one: Place, other: Place | undefined) =>
  !other || one.weight > other.weight || (one.weight === other.weight && one.at > other.at);

/** The place of the value every theme starts from, by token. */
function basesOf(css: string): Map<string, Place> {
  const bases = new Map<string, Place>();
  for (const { property, at, within } of declarationsIn(css)) {
    if (!property.startsWith("--") || !themesOf({ within }).includes(null)) continue;
    const place = { at, weight: weightOf(within, null) };
    if (outweighs(place, bases.get(property))) bases.set(property, place);
  }
  return bases;
}

/** Rules that give a theme its tokens, for a page that wears it or a browser that asks for it. */
export const themeBlock = (selector: string, values: readonly (readonly [string, string])[]) =>
  `${selector} {\n${values.map(([name, value]) => `  ${name}: ${value};\n`).join("")}}\n`;

/**
 * The blocks to put at a sheet's end for what a theme says of some tokens and that a browser would not
 * give them: what every theme starts from, written after, covers it. The values the theme is `given`
 * are put there too where it says nothing of a token, or where a block it shares with another theme
 * holds. One block for a page that wears the theme, one for a browser that asks for it and a page
 * that wears none, as the sheet says it.
 */
function lastWord(
  css: string,
  theme: string,
  names: Iterable<string>,
  given?: ReadonlyMap<string, string>,
): string[] {
  const saying = sayingsOf(css).get(theme);
  const worn = [...(saying?.worn ?? [`[data-theme="${theme}"]`])];
  const bases = basesOf(css);
  const wanted = new Set(names);
  const blockOf = (asked: boolean) => {
    const held = new Map<string, Place & { value: string }>();
    for (const { property: name, value, at, within } of declarationsIn(css)) {
      if (!wanted.has(name) || (within.length === 2) !== asked) continue;
      if (!themesOf({ within }).includes(theme)) continue;
      const place = { at, weight: weightOf(within, theme), value };
      if (outweighs(place, held.get(name))) held.set(name, place);
    }
    const lost = [...wanted].flatMap((name) => {
      const own = held.get(name);
      const value = given ? given.get(name) : own?.value;
      const holds = own && own.value === value && outweighs(own, bases.get(name));
      return value === undefined || holds ? [] : [[name, value] as const];
    });
    // Nothing written after a rule that weighs more holds, unless it weighs as much.
    const heavy = lost.some(([name]) => held.get(name)?.weight === 2) ? ":root" : "";
    const selector = asked ? ":root:not([data-theme])" : worn.map((one) => heavy + one).join(", ");
    return lost.length > 0 ? [themeBlock(selector, lost)] : [];
  };
  return [
    ...(saying?.asked.size ? blockOf(true) : []).map(
      (block) => `@media (prefers-color-scheme: ${theme}) {\n${block}}\n`,
    ),
    ...(worn.length > 0 ? blockOf(false) : []),
  ];
}

/** The tokens a theme added from another writes: those some theme changes, else the colours. */
function copied(tokens: readonly SheetToken[], from: string | null): Map<string, string> {
  const themed = tokens.filter((token) => Object.keys(token.themes).length > 0);
  const kinds = kindsOf(tokens);
  const chosen =
    themed.length > 0
      ? themed
      : tokens.filter((token) => kinds.get(token.name) === "color" && !ALIAS.test(token.value));
  return new Map(
    chosen.flatMap((token) => {
      const value = written(token, from) ?? token.value;
      return value ? [[token.name, value] as const] : [];
    }),
  );
}

/** The edits that change a theme's tokens, or add a theme (DSG-19), refused where the sheet has none such. */
export function tokensEdits(
  css: string,
  { theme, from, values }: Pick<TokensChangeInput, "theme" | "from" | "values">,
): Edit[] {
  const tokens = tokensOf(css);
  const named = new Set(tokens.map((token) => token.name));
  for (const name of Object.keys(values))
    if (!named.has(name)) throw refused(["values", name], `${name} is no token of variables.css`);
  const themes = new Set(tokens.flatMap((token) => Object.keys(token.themes)));
  if (from !== undefined && theme !== null && themes.has(theme))
    throw new AppError(`variables.css has a theme named ${theme} already`, "CONFLICT");
  if (from === undefined && theme !== null && !themes.has(theme))
    throw refused(["theme"], `variables.css has no theme named ${theme}`);
  if (typeof from === "string" && !themes.has(from))
    throw refused(["from"], `variables.css has no theme named ${from}`);

  const wanted = new Map([
    ...(from === undefined ? [] : copied(tokens, from)),
    ...Object.entries(values),
  ]);
  if (from !== undefined && wanted.size === 0)
    throw refused(["from"], "variables.css holds no colour for a theme to change");
  return valuesEdits(css, theme, wanted);
}

/**
 * The edits that give tokens of a sheet their values under a theme: each value put in place of the
 * one that holds, in every block of the theme that writes it, one the theme lacks added beside its
 * others, and at the sheet's end what would not hold where a browser reads it, a theme the sheet
 * lacks first of all. The sheet read again says exactly that, or the change is refused: a sheet left
 * open somewhere would swallow what is written after.
 */
export function valuesEdits(
  css: string,
  theme: string | null,
  wanted: ReadonlyMap<string, string>,
): Edit[] {
  const tokens = tokensOf(css);
  const blocks = blocksOf(css, theme);
  /** Those a block of the theme writes already: the others join each of them. */
  const known = new Set(tokens.flatMap((token) => (written(token, theme) ? [token.name] : [])));
  const missing = [...wanted].filter(([name]) => !known.has(name));
  const bases = theme === null ? null : basesOf(css);
  const edits: Edit[] = [];
  let size = css.length;
  const edit = (at: number, was: string, now: string) => {
    size += now.length - was.length;
    // Refused as its writing would be, before a sheet of as many blocks as tokens is built.
    if (size > SCREEN_LIMITS.variablesBytes)
      throw new AppError("variables.css would be too large with these values", "FILE_TOO_LARGE");
    edits.push({ at, was, now });
  };
  for (const { held, last } of blocks) {
    for (const [name, one] of held) {
      const value = wanted.get(name);
      const was = css.slice(one.at, one.at + one.value.length);
      if (value !== undefined && was !== value) edit(one.at, was, value);
    }
    // Where the value every theme starts from is written after, one here would hold nowhere.
    const place = { at: last.at, weight: weightOf(last.within, theme) };
    const joined = missing.filter(([name]) => outweighs(place, bases?.get(name)));
    if (joined.length > 0)
      edit(
        last.at + last.value.length,
        "",
        joined.map(([name, value]) => `;\n  ${name}: ${value}`).join(""),
      );
  }
  edits.sort((a, b) => a.at - b.at);
  let start = css.trim() === "" ? "" : css.endsWith("\n") ? "\n" : "\n\n";
  const append = (rules: readonly string[]) => {
    if (rules.length === 0) return;
    edit(css.length, "", `${start}${rules.join("\n")}`);
    start = "\n";
  };
  if (theme !== null) append(lastWord(edited(css, edits), theme, wanted.keys(), wanted));
  else {
    if (blocks.length === 0 && missing.length > 0) append([themeBlock(":root", missing)]);
    // A token a theme alone had: its base value is written after the theme's.
    const covered = tokens.filter(({ name }) => wanted.has(name) && !known.has(name));
    const themes = new Set(covered.flatMap((token) => Object.keys(token.themes)));
    fewThemes(themes.size);
    const sheet = edited(css, edits);
    append(
      [...themes].flatMap((one) =>
        lastWord(
          sheet,
          one,
          covered.flatMap((token) => (under(token, one) ? [token.name] : [])),
        ),
      ),
    );
  }

  const expected = tokens.map((token) => {
    const value = wanted.get(token.name);
    if (value === undefined) return token;
    return theme === null
      ? { ...token, value }
      : { ...token, themes: { ...token.themes, [theme]: value } };
  });
  // By name: a value put in a block above its token's own changes which is read first, and no more.
  const read = new Map(tokensOf(edited(css, edits)).map((token) => [token.name, token]));
  if (!Bun.deepEquals(read, new Map(expected.map((token) => [token.name, token]))))
    throw new AppError(
      "variables.css does not say those values once changed: write it whole first",
      "CONFLICT",
    );
  return edits;
}
