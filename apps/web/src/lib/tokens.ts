import type { DesignTokensDTO } from "@app/types/modules/design/dto";

/** The project's sheet, by its path in the files of its boards. */
export const SHEET = "variables.css";

/** A project's variable, as the sheet writes it. */
export type Token = DesignTokensDTO["tokens"][number];

const NAMED = /^var\(\s*(--[\w-]+)\s*(?:,.*)?\)$/;

/** The variable a value names whole, `--ink` of `var(--ink)`. */
export const nameIn = (value: string): string | null => NAMED.exec(value.trim())?.[1] ?? null;
export const short = (name: string) => name.replace(/^--/, "");

/** What a variable is worth once those it names are read; one that names itself is worth nothing. */
export function worthOf(token: Token, tokens: readonly Token[]): string | undefined {
  const seen = new Set<string>();
  let one: Token | undefined = token;
  while (one && !seen.has(one.name)) {
    seen.add(one.name);
    const named = nameIn(one.value);
    if (!named) return one.value;
    one = tokens.find((other) => other.name === named);
  }
  return undefined;
}

/** The variables as one theme gives them, `null` for the values every theme starts from. */
export const underTheme = (tokens: readonly Token[], theme: string | null): Token[] =>
  tokens.map((token) =>
    // A theme may be called `constructor`.
    theme !== null && Object.hasOwn(token.themes, theme)
      ? { ...token, value: token.themes[theme] ?? token.value }
      : token,
  );
