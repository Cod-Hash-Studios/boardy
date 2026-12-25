import type { TokenSkip } from "@app/types/modules/design/enums";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { AppError, issueAt } from "../../common/errors";
import { isObject } from "../../common/is-object";
import { declarationsIn } from "./css";
import { ROOT, SCHEME, selectorsOf, themesOf } from "./tokens";

/**
 * A file of tokens read as a sheet would write them (DSG-24): a Tailwind 4 theme, a sheet of
 * variables, or JSON as the Design Tokens Community Group writes it, Figma's own export included.
 * Nothing here is safe yet: `importOf()` judges every name and value.
 */

/** What a file says of one token under one theme, `null` where it names none: its value as CSS writes it. */
export type Said = { name: string; theme: string | null } & (
  | { value: string }
  | { why: TokenSkip }
);

export const unread = (message: string) =>
  new AppError(message, "VALIDATION_ERROR", { issues: [issueAt("body", ["text"], message)] });

export const saidIn = (text: string): Said[] =>
  /^\s*\{/.test(text) ? saidInJson(text) : saidInCss(text);

/** `.dark`, as Tailwind's own guides and most sheets say a theme: `[data-theme="dark"]` here. */
const CLASSED = /^(?::root|html)?\.(dark|light)$/i;

/** Longer than any list of selectors that says a theme: it is the page's own places. */
const LONGEST_SELECTOR = 1000;

/** The themes a block of a file holds under, however deep a layer or `@theme` puts it. */
function themesAt(within: readonly string[]): readonly (string | null)[] {
  if (within.some((one) => one.length > LONGEST_SELECTOR)) return [];
  const said = within
    .filter((one) => !/^@(layer|theme)\b/i.test(one))
    .map((one) =>
      selectorsOf([one.replace(/^@variant\s+(dark|light)$/i, ".$1")])
        .map((each) => each.replace(CLASSED, (_, theme) => `[data-theme="${theme.toLowerCase()}"]`))
        .join(),
    )
    .filter((one) => !selectorsOf([one]).some((each) => ROOT.test(each)));
  const [first = ":root", ...others] = said;
  return themesOf({
    within: SCHEME.test(first) && !others[0] ? [first, ":root"] : [first, ...others],
  });
}

function saidInCss(text: string): Said[] {
  // Declarations alone, copied out of their block, are the whole page's.
  const sheet = text.includes("{") ? text : `:root{${text}}`;
  const themes = new Map<readonly string[], readonly (string | null)[]>();
  const said: Said[] = [];
  for (const { property: name, value, within } of declarationsIn(sheet, 0, false, /^--[^\s*]+$/)) {
    const under = themes.get(within) ?? themesAt(within);
    themes.set(within, under);
    // Over several lines, as a shadow is written.
    const written = value.replace(/\s+/g, " ");
    if (under.length === 0) said.push({ name, theme: null, why: "place" });
    for (const theme of under) said.push({ name, theme, value: written });
    enough(said.length);
  }
  return said;
}

function enough(count: number): void {
  if (count > DESIGN_LIMITS.importValues)
    throw unread(`One import takes ${DESIGN_LIMITS.importValues} values at most`);
}

type Json = Readonly<Record<string, unknown>>;

interface FileToken {
  /** Its groups' names and its own, as another token calls it. */
  path: string;
  name: string;
  /** Whether one before it has that name. */
  doubled: boolean;
  /** Its own, or the one its nearest group gives. */
  type: string | undefined;
  value: unknown;
  token: Json;
}

/** Groups nest as folders do: past this many, or named past this many signs, one is left out whole. */
const DEEPEST = 32;
const LONGEST_PATH = 1000;

function saidInJson(text: string): Said[] {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw unread("This text opens as JSON and is not: give the file whole");
  }
  const found: FileToken[] = [];
  const said: Said[] = [];
  const taken = new Set<string>();
  /** `deep`: the groups gone into, `$root` too, which adds nothing to a path. */
  const read = (
    group: Json,
    path: readonly string[],
    inherited: string | undefined,
    deep: number,
  ) => {
    const type = textOf(group.$type) ?? inherited;
    for (const [key, one] of Object.entries(group)) {
      if (!isObject(one) || (key.startsWith("$") && key !== "$root")) continue;
      const at = key === "$root" ? path : [...path, key];
      if (deep > DEEPEST || at.reduce((sum, step) => sum + step.length, 0) > LONGEST_PATH) {
        said.push({ name: slugOf(at), theme: null, why: "name" });
        enough(said.length);
        continue;
      }
      // `value` alone: the writing before the format's own, and the project's export.
      const value = one.$value ?? (isObject(one.value) ? undefined : one.value);
      if (value !== undefined) {
        const own = textOf(one.$type) ?? textOf(one.type) ?? type;
        const name = isOurs(one) ? `--${at.join("-")}` : slugOf(at);
        found.push({
          path: at.join("."),
          name,
          doubled: taken.has(name),
          type: own,
          value,
          token: one,
        });
        taken.add(name);
        enough(found.length);
      } else read(one, at, type, deep + 1);
    }
  };
  if (isObject(file)) read(file, [], undefined, 1);
  const byPath = new Map(found.map((one) => [one.path, one]));
  const named = (path: string) => {
    const at = path.replace(/\.\$root$/, "");
    const one = byPath.get(at);
    // Left out with the one that has its name already, whose value is another.
    return one?.doubled ? null : (one?.name ?? slugOf(at.split(".")));
  };
  for (const one of found) {
    const { name } = one;
    const say = (theme: string | null, value: string | null, why: TokenSkip = "type") =>
      said.push({ name, theme, ...(value === null ? { why } : { value }) });
    if (one.doubled) say(null, null, "name");
    else {
      const why = aliasIn(one.value) === undefined ? "type" : "reference";
      say(null, cssOf(one.value, typeOf(one), named), why);
      if (isOurs(one.token) && isObject(one.token.themes))
        for (const [theme, value] of Object.entries(one.token.themes))
          say(theme, textOf(value) ?? null);
    }
    enough(said.length);
  }
  return said;
}

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** A token of `tokensJson()`, whose key is its name to the letter. */
const isOurs = (token: Json) => typeof token.kind === "string" && token.$value === undefined;

/** `Colors / Brand Blue / 500` is `--colors-brand-blue-500`. */
const slugOf = (path: readonly string[]) =>
  `--${path
    .map((step) =>
      step
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .replace(/([a-z\d])([A-Z])/g, "$1-$2")
        .toLowerCase()
        .replace(/[^a-z\d_]+/g, "-")
        .replace(/^-|-$/g, ""),
    )
    .filter(Boolean)
    .join("-")}`;

/** The uses a variable of Figma's is kept to that ask a length, which its export writes as a number. */
const LONG =
  /^(WIDTH_HEIGHT|GAP|CORNER_RADIUS|FONT_SIZE|LINE_HEIGHT|LETTER_SPACING|PARAGRAPH_SPACING|PARAGRAPH_INDENT|STROKE_FLOAT|EFFECT_FLOAT)$/;
/** And what its name says when it is kept to none. */
const LONG_NAMED =
  /^(?!.*-(?:opacity|alpha|ratio|weight)(?:-|$)).*-(?:radius|radii|round|rounded|space|spacing|gap|padding|margin|gutter|inset|size|leading|width|height|border|stroke|blur)(?:-|$)/;

/** The type a value is read by: Figma knows numbers and texts alone. */
function typeOf({ type, token, name }: FileToken): string | undefined {
  const figma = isObject(token.$extensions) ? token.$extensions : {};
  if (!Object.keys(figma).some((key) => key.startsWith("com.figma."))) return type;
  const all = figma["com.figma.scopes"];
  const scopes = Array.isArray(all) ? all.filter((one) => one !== "ALL_SCOPES").map(String) : [];
  const any = scopes.length === 0;
  if (type === "number" && (any ? LONG_NAMED.test(name) : scopes.some((one) => LONG.test(one))))
    return "dimension";
  if (type === "string" && (any ? /font|family/.test(name) : scopes.includes("FONT_FAMILY")))
    return "fontFamily";
  return type;
}

/** The names the format gives the weights, as numbers: CSS knows two of them. */
const WEIGHTS: Readonly<Record<string, number>> = {
  thin: 100,
  hairline: 100,
  "extra-light": 200,
  "ultra-light": 200,
  light: 300,
  normal: 400,
  regular: 400,
  book: 400,
  medium: 500,
  "semi-bold": 600,
  "demi-bold": 600,
  bold: 700,
  "extra-bold": 800,
  "ultra-bold": 800,
  black: 900,
  heavy: 900,
  "extra-black": 950,
  "ultra-black": 950,
};

/** The types whose value stands as it is written. */
const PLAIN = new Set(["color", "dimension", "duration", "number", "shadow", "cubicBezier"]);

/** The name of the token called by its path, `null` for one that is left out. */
type Named = (path: string) => string | null;

/** The path of the token a value is, as the format writes it: `{colors.brand}`. */
const aliasIn = (value: unknown): string | undefined =>
  typeof value === "string" ? /^\s*\{([^{}]+)\}\s*$/.exec(value)?.[1] : undefined;

/** A value of the format as CSS writes it, `null` for one that has no writing as one value. */
function cssOf(value: unknown, type: string | undefined, named: Named): string | null {
  const other = aliasIn(value);
  if (other !== undefined) {
    const name = named(other);
    return name && `var(${name})`;
  }
  if (type === "fontFamily") {
    const families = Array.isArray(value) ? value : [value];
    return families.every((one) => typeof one === "string")
      ? families.map(familyOf).join(", ")
      : null;
  }
  if (type === "fontWeight" && typeof value === "string")
    return String(Object.hasOwn(WEIGHTS, value) ? WEIGHTS[value] : value);
  if (typeof value === "string") return type === undefined || PLAIN.has(type) ? value : null;
  if (typeof value === "number")
    return type === "dimension" ? `${rounded(value)}px` : rounded(value);
  if (type === "cubicBezier" && Array.isArray(value))
    return `cubic-bezier(${value.map(partOf).join(", ")})`;
  if (type === "shadow") {
    const layers = (Array.isArray(value) ? value : [value]).map((one) => layerOf(one, named));
    return layers.includes(null) ? null : layers.join(", ");
  }
  if (!isObject(value)) return null;
  if (type === "color") return colorIn(value);
  return "unit" in value ? `${partOf(value.value)}${partOf(value.unit)}` : null;
}

/** A number as short as it says the same: Figma writes 0.06666667014360428. */
const rounded = (value: number) => String(Number(value.toFixed(5)));
const partOf = (value: unknown) =>
  typeof value === "number" ? rounded(value) : (textOf(value) ?? "?");

/** A generic family or a list already written stands as it is; a name is quoted. */
const familyOf = (family: string) =>
  /^[a-z-]+$|[,"']/.test(family) ? family : `"${family.trim()}"`;

function layerOf(layer: unknown, named: Named): string | null {
  if (typeof layer === "string") return cssOf(layer, "shadow", named);
  if (!isObject(layer)) return null;
  const lengths = [layer.offsetX, layer.offsetY, layer.blur ?? 0, layer.spread ?? 0];
  const parts = [
    ...lengths.map((one) => cssOf(one, "dimension", named)),
    cssOf(layer.color, "color", named),
  ];
  return parts.includes(null)
    ? null
    : [...(layer.inset === true ? ["inset"] : []), ...parts].join(" ");
}

/** The spaces CSS has a function of its own for, and the unit each part takes there. */
const SPACES: Readonly<Record<string, readonly string[]>> = {
  hsl: ["", "%", "%"],
  hwb: ["", "%", "%"],
  lab: ["", "", ""],
  lch: ["", "", ""],
  oklab: ["", "", ""],
  oklch: ["", "", ""],
};

/** `{ colorSpace, components, alpha, hex }`; the 8 bits of a screen's own space said as hexadecimal. */
function colorIn({ colorSpace, components, alpha = 1, hex }: Json): string | null {
  if (typeof colorSpace !== "string" || !Array.isArray(components)) return textOf(hex) ?? null;
  const said = components.map(partOf);
  const veil = alpha === 1 ? "" : ` / ${partOf(alpha)}`;
  if (colorSpace === "srgb" && components.every((one) => typeof one === "number")) {
    const bytes = components.map((one) => Math.round(Math.min(1, Math.max(0, one)) * 255));
    return veil
      ? `rgb(${bytes.join(" ")}${veil})`
      : `#${bytes.map((one) => one.toString(16).padStart(2, "0")).join("")}`;
  }
  const units = Object.hasOwn(SPACES, colorSpace) ? SPACES[colorSpace] : undefined;
  if (!units) return `color(${[colorSpace, ...said].join(" ")}${veil})`;
  const parts = said.map((one, at) => (one === "none" ? one : `${one}${units[at] ?? ""}`));
  return `${colorSpace}(${parts.join(" ")}${veil})`;
}
