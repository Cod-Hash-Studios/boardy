import type { DesignKind, TokenKind } from "@app/types/modules/design/enums";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { colorOf } from "./color";
import { type Declaration, declarationsIn } from "./css";

/** A custom property of a project's sheet, and what it is worth. */
export interface SheetToken {
  /** With its dashes: `--green-700`. */
  name: string;
  value: string;
  /** What it is worth under each theme of the sheet that writes it again. */
  themes: Record<string, string>;
  /** Written again for a width or for one place of the page: its value does not hold everywhere. */
  local: boolean;
}

/** What a theme writes of a token; the sheet may call one `constructor`. */
export const under = ({ themes }: Pick<SheetToken, "themes">, theme: string): string | undefined =>
  Object.hasOwn(themes, theme) ? themes[theme] : undefined;

/** Where a sheet writes what holds everywhere. */
export const ROOT = /^(:root|html|:host|\*)$/;
/** `[data-theme="dark"]`, alone or on the root, and nothing beside: `[data-theme="dark"] .card` is a place. */
const THEME = /^(?::root|html)?\[\s*data-theme\s*=\s*["']?([\w-]+)["']?\s*\]$/;
/** The browser's own scheme, asked of alone, and the whole page under it unless it wears a theme. */
export const SCHEME =
  /^@media\s*(?:(?:screen|all)\s+and\s*)?\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)$/i;
const UNWORN = /^(?::root|html):not\(\s*\[\s*data-theme[^\]]*\]\s*\)$/;

export const selectorsOf = (within: readonly string[]) =>
  (within.at(-1) ?? "").split(",").map((one) => one.trim());

function judged(within: readonly string[]): readonly (string | null)[] {
  const selectors = selectorsOf(within);
  if (within.length === 2) {
    const scheme = SCHEME.exec(within[0] ?? "")?.[1]?.toLowerCase();
    return scheme && selectors.every((one) => ROOT.test(one) || UNWORN.test(one)) ? [scheme] : [];
  }
  if (within.length !== 1) return [];
  if (selectors.some((one) => ROOT.test(one))) return [null];
  const themes = new Set(selectors.flatMap((one) => THEME.exec(one)?.[1] ?? []));
  // Each of its tokens would be told under each of them: 137 kB of a sheet took 1.2 GB. None of the
  // first alone, or what changes under another would go untold.
  if (themes.size > DESIGN_LIMITS.themesAtOnce) return [];
  // `.dark, [data-theme="dark"]` says one theme two ways; `.card` beside it is a place.
  return selectors.every(
    (one) => THEME.test(one) || themes.has(one.replace(/^(:root|html)?\./, "")),
  )
    ? [...themes]
    : [];
}

const read = new WeakMap<readonly string[], readonly (string | null)[]>();

/**
 * The themes a declaration holds under, `null` for everywhere; none for one place of the page alone.
 * Read once for a block, whose declarations share what holds them.
 */
export function themesOf({ within }: Pick<Declaration, "within">): readonly (string | null)[] {
  const themes = read.get(within) ?? judged(within);
  read.set(within, themes);
  return themes;
}

/** The names a sheet gives the whole page by any rule, one of a layer or for a width included. */
export function rootNames(css: string): Set<string> {
  const names = new Set<string>();
  /** Judged once for a block, whose declarations share what holds them. */
  const whole = new Map<readonly string[], boolean>();
  for (const { property, within } of declarationsIn(css)) {
    if (!property.startsWith("--")) continue;
    const held =
      whole.get(within) ??
      (themesOf({ within }).length > 0 || selectorsOf(within).some((one) => ROOT.test(one)));
    whole.set(within, held);
    if (held) names.add(property);
  }
  return names;
}

/** How a sheet says a theme: under the browser's scheme, and where a page wears it. */
interface Saying {
  asked: Set<string>;
  worn: Set<string>;
}

/** The blocks each theme of a sheet writes its tokens in, each said one way. */
export function sayingsOf(css: string): Map<string, Saying> {
  const sayings = new Map<string, Saying>();
  const blocks = new Set(
    declarationsIn(css).flatMap((one) => (one.property.startsWith("--") ? [one.within] : [])),
  );
  for (const within of blocks)
    for (const theme of themesOf({ within })) {
      if (theme === null) continue;
      const saying = sayings.get(theme) ?? { asked: new Set(), worn: new Set() };
      sayings.set(theme, saying);
      for (const one of selectorsOf(within)) {
        if (within.length === 2) saying.asked.add(one.replace(/\s+/g, ""));
        else if (THEME.exec(one)?.[1] === theme) saying.worn.add(`[data-theme="${theme}"]`);
        else if (one.endsWith(`.${theme}`)) saying.worn.add(`.${theme}`);
      }
    }
  return sayings;
}

/** The tokens of a sheet, in the order first written; the last writing of one holds, as in a browser. */
export function tokensOf(css: string): SheetToken[] {
  const found = new Map<string, SheetToken>();
  const local = new Set<string>();
  for (const one of declarationsIn(css)) {
    if (!one.property.startsWith("--")) continue;
    const themes = themesOf(one);
    if (themes.length === 0) {
      local.add(one.property);
      continue;
    }
    const token = found.get(one.property) ?? {
      name: one.property,
      value: "",
      themes: {},
      local: false,
    };
    for (const theme of themes)
      if (theme === null) token.value = one.value;
      else token.themes[theme] = one.value;
    found.set(one.property, token);
  }
  return [...found.values()].map((token) => ({ ...token, local: local.has(token.name) }));
}

/** What names say of a token whose value does not, the first that fits. */
const NAMED: readonly [RegExp, TokenKind][] = [
  [/shadow|elevation/, "shadow"],
  // `--background-size` is no radius.
  [/radius|\bround/, "radius"],
  [/space|spacing|gap|padding|margin|gutter|inset/, "spacing"],
  [/text|size|leading/, "size"],
  [/font|family|serif|sans|mono/, "font"],
];
const LENGTH = /^(-?[\d.]+(px|r?em|v[wh]|%|ch)|0|(calc|clamp|min|max)\(.*\))$/i;
export const ALIAS = /^var\(\s*(--[\w-]+)\s*(?:,.*)?\)$/;

/** What each token is for: its value first, one that names another being what that one is, then its name. */
export function kindsOf(tokens: readonly SheetToken[]): Map<string, TokenKind> {
  const byName = new Map(tokens.map((token) => [token.name, token]));
  const kinds = new Map<string, TokenKind>();
  for (const token of tokens) {
    // Followed to the one that names no other, whatever their number, which tells all of them.
    const way = new Set<string>();
    let last = token;
    while (!kinds.has(last.name)) {
      way.add(last.name);
      const other = byName.get(ALIAS.exec(worthOfToken(last))?.[1] ?? "");
      // One that names itself in the end: its own name says what it can.
      if (!other || way.has(other.name)) break;
      last = other;
    }
    const kind = kinds.get(last.name) ?? kindAlone(last.name, worthOfToken(last));
    for (const name of way) kinds.set(name, kind);
  }
  return kinds;
}

const worthOfToken = (token: SheetToken) => token.value || (Object.values(token.themes)[0] ?? "");

function kindAlone(name: string, value: string): TokenKind {
  if (colorOf(value)) return "color";
  const said = NAMED.find(([names]) => names.test(name))?.[1] ?? "other";
  const length = LENGTH.test(value);
  // `--font-14: 14px` is a size, `--text-body: Inter, sans-serif` a family.
  if (said === "font" && length) return "size";
  if (said === "size" && !length) return /[a-z]/i.test(value) ? "font" : "other";
  return (said === "radius" || said === "spacing") && !length && !/\s/.test(value) ? "other" : said;
}

/** What a value written in full is compared by, as `valuesOf` says it; `null` for none of its kind. */
export function worthOf(kind: DesignKind, value: string): string | null {
  if (kind === "color") {
    const color = colorOf(value);
    return color?.alpha === 1 ? color.hex : null;
  }
  const pixels = Number(/^(\d+(?:\.\d+)?|\.\d+)px$/i.exec(value)?.[1] ?? 0);
  return pixels > 0 ? String(pixels) : null;
}

/** That value as a sheet writes it. */
export const writtenOf = (kind: DesignKind, key: string) => (kind === "color" ? key : `${key}px`);

/** A length's kind, which its name says. */
const kindNamed = (name: string): DesignKind | null =>
  /radius|\bround/.test(name) ? "radius" : /text|font|size/.test(name) ? "size" : null;

/**
 * What a token may stand for: a colour, or a length whose name says which. One a theme, a
 * width or a place of the page changes stands for nothing written in full, which holds everywhere.
 */
export const standsFor = ({ name, value, themes, local }: SheetToken): Worth | null =>
  local || Object.keys(themes).length > 0 ? null : worthNamed(name, value);

export interface Worth {
  kind: DesignKind;
  key: string;
}

/** What a value under that name is worth, `null` for one no file is searched for. */
export function worthNamed(name: string, value: string): Worth | null {
  const kind = worthOf("color", value) ? "color" : kindNamed(name);
  const key = kind && worthOf(kind, value);
  return kind && key ? { kind, key } : null;
}
