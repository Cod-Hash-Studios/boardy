import { isWhole } from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { AppError } from "../../common/errors";
import { declarationsIn, namedIn } from "./css";
import { fewThemes, themeBlock } from "./themes";
import { rootNames, type SheetToken, sayingsOf, tokensOf } from "./tokens";

/** What a kit holds. */
interface Offered {
  tokens: readonly SheetToken[];
  /** By path: `parts/bouton.html`. */
  parts: ReadonlyMap<string, string>;
}

interface Lacking {
  /** The tokens the sheet lacks. */
  tokens: string[];
  /** The sheet once it gives them, `undefined` when it lacks none. */
  sheet: string | undefined;
  /** Those it is worth something else for: its own stay. */
  kept: string[];
}

interface Bringing extends Lacking {
  /** The parts the board lacks. */
  parts: Map<string, string>;
}

const refused = (message: string) => new AppError(message, "CONFLICT");

/** Those a sheet has among the themes some tokens are given. */
const within = (token: SheetToken, themes: ReadonlySet<string>): Record<string, string> =>
  Object.fromEntries(Object.entries(token.themes).filter(([theme]) => themes.has(theme)));

/**
 * Tokens as a project takes them: worth something under `themes` alone. The browser's
 * scheme holds under whatever theme a page wears, so each other theme says the value it starts from.
 */
function themedAs(
  lacking: readonly SheetToken[],
  sayings: ReadonlyMap<string, { asked: ReadonlySet<string>; worn: ReadonlySet<string> }>,
  themes: ReadonlySet<string>,
): SheetToken[] {
  const asked = [...sayings].filter(([, saying]) => saying.asked.size > 0).map(([theme]) => theme);
  const worn = [...sayings].filter(([, saying]) => saying.worn.size > 0).map(([theme]) => theme);
  const given = lacking.map((token) => ({ token, own: within(token, themes) }));
  const schemed = given.some(({ own }) => asked.some((theme) => Object.hasOwn(own, theme)));
  const written = new Set([
    ...given.flatMap(({ own }) => Object.keys(own)),
    ...(schemed ? worn : []),
  ]);
  fewThemes(written.size);
  return given.map(({ token, own }) => ({
    ...token,
    themes: asked.some((theme) => Object.hasOwn(own, theme))
      ? { ...Object.fromEntries(worn.map((theme) => [theme, token.value])), ...own }
      : own,
  }));
}

/**
 * The sheet with the tokens it lacks at its end, every one of its own as it was. A theme's values
 * come with them, after them since the two weigh the same, where the sheet has that theme, or has
 * no token yet: a project that chose its themes is given no other, but by `every`, who brings them
 * on purpose. Read again once, whatever their number: both sheets are untrusted.
 */
export function withLacking(css: string, lacking: readonly SheetToken[], every = false): string {
  const held = tokensOf(css);
  const bare = held.length === 0;
  const sayings = sayingsOf(css);
  const known = new Set([
    ...sayings.keys(),
    ...(every ? lacking.flatMap((token) => Object.keys(token.themes)) : []),
  ]);
  const given = bare ? lacking : themedAs(lacking, sayings, known);
  for (const { name, value, themes } of given)
    if (![value, ...Object.values(themes)].every(isWhole))
      throw refused(`The value of ${name} leaves something open: write it whole first`);
  const under = (theme: string) =>
    given.flatMap(({ name, themes }) =>
      Object.hasOwn(themes, theme) ? [[name, themes[theme] ?? ""] as const] : [],
    );
  const themes = [...new Set(given.flatMap((token) => Object.keys(token.themes)))];
  const asked = themes.flatMap((theme) => {
    const selectors = [...(sayings.get(theme)?.asked ?? [])].join(", ");
    return selectors
      ? [`@media (prefers-color-scheme: ${theme}) {\n${themeBlock(selectors, under(theme))}}\n`]
      : [];
  });
  const worn = themes.flatMap((theme) => {
    const saying = sayings.get(theme);
    const selectors = saying ? [...saying.worn].join(", ") : `[data-theme="${theme}"]`;
    return selectors ? [themeBlock(selectors, under(theme))] : [];
  });
  const sheet = [
    ...(css.trim() ? [`${css.trimEnd()}\n`] : []),
    themeBlock(
      ":root",
      given.map(({ name, value }) => [name, value]),
    ),
    ...asked,
    ...worn,
  ].join("\n");
  // Refused as its writing would be, before it is read.
  if (Buffer.byteLength(sheet) > SCREEN_LIMITS.variablesBytes)
    throw new AppError("variables.css would be too large with these tokens", "FILE_TOO_LARGE");
  const local = new Set(declarationsIn(css).map((one) => one.property));
  if (
    !Bun.deepEquals(tokensOf(sheet), [
      ...held,
      ...given.map((token) => ({ ...token, local: local.has(token.name) })),
    ])
  )
    throw refused("variables.css does not close its last rule: write it whole first");
  return sheet;
}

/** The tokens some files name, with those these are made of but where the project has the name. */
export function askedOf(
  texts: Iterable<string>,
  tokens: readonly SheetToken[],
  held: ReadonlySet<string>,
): readonly SheetToken[] {
  const known = new Map(tokens.map((token) => [token.name, token]));
  // Any mention counts: an SVG's attribute and a class name one as well as a declaration.
  const asked = new Set([...texts].flatMap((text) => [...namedIn(text)]));
  // A set is read to its end as it grows.
  for (const name of asked) {
    const token = held.has(name) ? undefined : known.get(name);
    if (token)
      for (const one of [token.value, ...Object.values(token.themes)])
        for (const used of namedIn(one)) asked.add(used);
  }
  return tokens.filter(({ name }) => asked.has(name));
}

/** What a sheet lacks of some tokens; its own values stay. */
export function lackingOf(css: string, tokens: readonly SheetToken[]): Lacking {
  const own = new Map(tokensOf(css).map((token) => [token.name, token]));
  const held = rootNames(css);
  // One only a theme gives is worth nothing outside it.
  const lacking = tokens.filter(({ name, value }) => value !== "" && !held.has(name));
  return {
    tokens: lacking.map((token) => token.name),
    sheet: lacking.length > 0 ? withLacking(css, lacking) : undefined,
    kept: tokens
      .filter((token) => held.has(token.name) && differs(token, own.get(token.name)))
      .map(({ name }) => name),
  };
}

/** Whether a project's own token is worth something else, in a theme the two have too. */
const differs = (theirs: SheetToken, own: SheetToken | undefined) =>
  own === undefined ||
  own.value !== theirs.value ||
  Object.entries(theirs.themes).some(
    ([theme, value]) => Object.hasOwn(own.themes, theme) && own.themes[theme] !== value,
  );

/** What of `offered` a board takes, its own files and its project's own values left as they are. */
export function bringingOf(
  css: string,
  held: ReadonlyMap<string, string>,
  { tokens, parts }: Offered,
): Bringing {
  return {
    ...lackingOf(css, tokens),
    parts: new Map([...parts].filter(([path]) => !held.has(path))),
    // A kit's files alone: its values are but a start, which any project has its own of.
    kept: [...parts]
      .filter(([path, text]) => (held.get(path) ?? text) !== text)
      .map(([path]) => path),
  };
}
