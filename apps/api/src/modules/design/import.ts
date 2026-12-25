import type { TokensImportedDTO } from "@app/types/modules/design/dto";
import type { TokenSkip } from "@app/types/modules/design/enums";
import { heldThemeSchema, type TokensImportInput } from "@app/types/modules/design/inputs";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { isStyleValue } from "@app/types/modules/screens/inputs";
import { clipped } from "../../common/clipped";
import { withLacking } from "./bring";
import { colorOf } from "./color";
import { edited } from "./rewrite";
import { type Asked, keepStanding } from "./standing";
import { namingOf } from "./tailwind";
import { valuesEdits } from "./themes";
import { saidIn, unread } from "./token-files";
import { ALIAS, kindsOf, rootNames, type SheetToken, tokensOf, under } from "./tokens";

/** The functions a value may call: those that work out a number, a colour or a curve, and load nothing. */
const FUNCTIONS = new Set(
  "var calc min max clamp round mod rem abs sign pow sqrt hypot log exp sin cos tan asin acos atan atan2 rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient cubic-bezier steps linear".split(
    " ",
  ),
);
/** Words that say nothing of a token but to forget it. */
const CASCADE = /^(initial|inherit|unset|revert|revert-layer)$/i;
const LONGEST = 300;

/** Whether a stranger's value is one, alone: no address in a string either, nothing that runs or loads. */
const isTokenValue = (value: string): boolean =>
  value.length <= LONGEST &&
  value.trim() !== "" &&
  !/[:@!?\p{Cc}\p{Surrogate}]|\/\//u.test(value) &&
  !CASCADE.test(value) &&
  isStyleValue(value) &&
  [...value.matchAll(/([^\s(),/*+]*)\(/g)].every(
    ([, name = ""]) => name === "" || FUNCTIONS.has(name.toLowerCase()),
  );

const isTokenName = (name: string) =>
  name.length <= DESIGN_LIMITS.tokenName && /^--[a-z_][\w-]*$/i.test(name);

const isThemeName = (theme: string) => heldThemeSchema.safeParse(theme).success;

/** A name as it is said back, whatever a stranger's file calls it. */
const toldAs = (name: string) => clipped(name, DESIGN_LIMITS.toldSigns);

/** What a file brings to a sheet, and that sheet once it has it, `undefined` when it says nothing new. */
export interface Imported extends Pick<TokensImportedDTO, "added" | "changed" | "ignored"> {
  same: number;
  css: string | undefined;
}

/** What a file of tokens would add to a project's sheet and change in it (DSG-24). */
export function importOf(
  css: string,
  { text, theme: own }: Pick<TokensImportInput, "text" | "theme">,
): Imported {
  const tokens = tokensOf(css);
  const held = new Map(tokens.map((token) => [token.name, token]));
  const ignored: Imported["ignored"] = [];
  const asked = askedOf(text, own, { tokens, held, names: rootNames(css) }, ignored);
  keepStanding(asked, held, (name, theme, why) => ignored.push({ name, theme, why }));

  let same = 0;
  const wanted: SheetToken[] = [];
  const changed: Omit<Imported["changed"][number], "kind">[] = [];
  for (const [name, values] of asked) {
    const token = held.get(name);
    const fresh = [...values].filter(([theme, after]) => {
      const before = theme === null ? token?.value : token && under(token, theme);
      if (before !== undefined && isSame(before, after)) return false;
      if (token) changed.push({ name, theme, before: before || null, after });
      return true;
    });
    same += values.size - fresh.length;
    if (fresh.length === 0) continue;
    const themes = Object.fromEntries(
      fresh.flatMap(([theme, value]) => (theme ? [[theme, value]] : [])),
    );
    wanted.push({ name, value: values.get(null) ?? token?.value ?? "", themes, local: false });
  }
  if (
    new Set(wanted.flatMap(({ themes }) => Object.keys(themes))).size > DESIGN_LIMITS.themesAtOnce
  )
    throw unread(`One import gives ${DESIGN_LIMITS.themesAtOnce} themes at most`);
  const added = wanted.filter(({ name }) => !held.has(name));
  const anew = new Set(wanted.map(({ name }) => name));
  const kinds = kindsOf([...tokens.filter(({ name }) => !anew.has(name)), ...wanted]);
  const kindOf = (name: string) => kinds.get(name) ?? "other";
  return {
    added: added.map(({ name, value, themes }) => ({ name, kind: kindOf(name), value, themes })),
    changed: changed.map((one) => ({ ...one, kind: kindOf(one.name) })),
    ignored,
    same,
    css: wanted.length > 0 ? sheetWith(css, changed, added) : undefined,
  };
}

/** The spaces wider than a screen's own, where two colours are read as one once cut to it. */
const WIDE = /^(ok)?l(ab|ch)\(|^color\(/i;

/** A value whatever the spaces it is written with. */
const closed = (value: string) => value.replace(/\s+/g, " ").replaceAll(/ ?, ?/g, ",");

/** Two writings of one list, or of one colour, are one value. */
function isSame(before: string, after: string): boolean {
  if (closed(before) === closed(after)) return true;
  if (WIDE.test(before) || WIDE.test(after)) return false;
  const [one, other] = [colorOf(before), colorOf(after)];
  return one !== null && other !== null && one.hex === other.hex && one.alpha === other.alpha;
}

interface Sheet {
  tokens: readonly SheetToken[];
  held: ReadonlyMap<string, SheetToken>;
  /** Every name the sheet gives the whole page, by whatever rule. */
  names: ReadonlySet<string>;
}

/** What a file says that a sheet may take, each name and each value judged alone. */
function askedOf(
  text: string,
  own: string | null,
  { tokens, held, names }: Sheet,
  ignored: Imported["ignored"],
): Asked {
  const asked: Asked = new Map();
  /** The names a Tailwind theme gives the project's own tokens, as its export says them (DSG-14). */
  const ours = new Map(
    /@theme\b/i.test(text)
      ? [...namingOf(tokens).called].flatMap(([name, called]) =>
          names.has(called) ? [] : [[called, name] as const],
        )
      : [],
  );
  /** The name a file gives each value by, for two of its names may be one token of the project's. */
  const givers = new Map<string, string>();
  for (const said of saidIn(text)) {
    const name = ours.get(said.name) ?? said.name;
    const theme = said.theme ?? own;
    const leave = (why: TokenSkip) =>
      ignored.push({ name: toldAs(name), theme: theme === null ? null : toldAs(theme), why });
    if (!isTokenName(name) || (theme !== null && !isThemeName(theme))) leave("name");
    else if (names.has(name) && !held.has(name)) leave("own");
    else if ("why" in said) leave(said.why);
    else {
      const value = said.value.replace(/--[\w-]+/g, (one) => ours.get(one) ?? one).trim();
      // `--color-ink: var(--ink)`, read as the token itself, says nothing of it.
      if (ours.has(said.name) && ALIAS.exec(value)?.[1] === name) continue;
      if (!isTokenValue(value)) {
        leave("value");
        continue;
      }
      const values = asked.get(name) ?? new Map<string | null, string>();
      const giver = `${name} ${theme}`;
      // The last holds, as in a sheet: the other name's is said to be left.
      if ((givers.get(giver) ?? said.name) !== said.name && values.get(theme) !== value)
        leave("name");
      givers.set(giver, said.name);
      asked.set(name, values.set(theme, value));
    }
  }
  return asked;
}

/** The sheet with the values it holds changed where they stand, then the tokens it lacks at its end. */
function sheetWith(
  css: string,
  changed: readonly { name: string; theme: string | null; after: string }[],
  added: readonly SheetToken[],
): string {
  const themes = new Map<string | null, Map<string, string>>();
  for (const { name, theme, after } of changed)
    themes.set(theme, (themes.get(theme) ?? new Map<string, string>()).set(name, after));
  const sheet = [...themes].reduce(
    (text, [theme, values]) => edited(text, valuesEdits(text, theme, values)),
    css,
  );
  return added.length > 0 ? withLacking(sheet, added, true) : sheet;
}
