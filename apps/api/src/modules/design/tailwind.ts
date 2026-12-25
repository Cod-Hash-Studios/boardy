import type { TokenKind } from "@app/types/modules/design/enums";
import { isWhole } from "@app/types/modules/screens/inputs";
import type { Spend } from "./cascade";
import { colorOf } from "./color";
import { type Declaration, declarationsIn } from "./css";
import { ALIAS, kindsOf, type SheetToken, standsFor, themesOf, under } from "./tokens";

/** A screen's declarations as Tailwind 4 classes, and its tokens as Tailwind's theme (DSG-14). */

export interface Naming {
  /** What the theme calls each token: `--papier` is `--color-papier`. */
  called: ReadonlyMap<string, string>;
  /** What stands for a value written in full: `color #f2f1ef`, `spacing 24`. */
  standing: ReadonlyMap<string, string>;
}

const SPACES: Partial<Record<TokenKind, string>> = {
  color: "color",
  size: "text",
  spacing: "spacing",
  radius: "radius",
  shadow: "shadow",
  font: "font",
};
/** What a token's own name may say of its kind already, once is enough. */
const SAID: Partial<Record<TokenKind, RegExp>> = {
  color: /^colou?r-(?=.)/,
  size: /^(text|size|font-size|font)-(?=.)/,
  spacing: /^(spacing|space)-(?=.)/,
  radius: /^(radius|rounded)-(?=.)/,
  shadow: /^shadow-(?=.)/,
  font: /^(font-family|font)-(?=.)/,
};
/** Words Tailwind's own classes end with: `text-center`, `bg-cover`, `text-base`. */
const TAKEN = new Set(
  "base xs sm lg xl left center right justify start end top bottom cover contain fixed local scroll clip none auto transparent current inherit wrap nowrap balance pretty ellipsis solid dashed dotted double hidden collapse separate x y t r b l s e full px screen fit min max inner bold medium normal light thin black".split(
    " ",
  ),
);

/** What each token is called in a Tailwind theme, and what it stands for. */
export function namingOf(tokens: readonly SheetToken[]): Naming {
  const kinds = kindsOf(tokens);
  const called = new Map<string, string>();
  const standing = new Map<string, string>();
  const names = new Set<string>();
  for (const token of tokens) {
    const kind = kinds.get(token.name) ?? "other";
    const space = SPACES[kind];
    // One only a theme gives is worth nothing to a class outside it.
    if (!space || !token.value) continue;
    const bare = token.name.slice(2);
    const said = SAID[kind];
    let name = said ? bare.replace(said, "") : bare;
    // `--spacing-8` would change what `p-8` is worth; a colour and a size share `text-`.
    if (kind === "spacing" && /^\d/.test(name)) name = `space-${name}`;
    else if (TAKEN.has(name)) name = `${kind}-${name}`;
    const apart = kind === "size" ? "color" : kind === "color" ? "text" : space;
    while (names.has(`${space} ${name}`) || names.has(`${apart} ${name}`)) name = `${name}-${kind}`;
    names.add(`${space} ${name}`);
    called.set(token.name, `--${space}-${name}`);
    const worth = standsFor(token);
    const pixels = /^(\d+(?:\.\d+)?)px$/.exec(token.value)?.[1];
    const steady = !token.local && Object.keys(token.themes).length === 0;
    const key = worth
      ? `${worth.kind} ${worth.key}`
      : kind === "spacing" && pixels && steady
        ? `spacing ${Number(pixels)}`
        : (kind === "font" || kind === "shadow") && steady
          ? `${kind} ${token.value}`
          : null;
    if (key && !standing.has(key)) standing.set(key, token.name);
  }
  return { called, standing };
}

/** A value naming the theme's tokens where it named the sheet's. */
export const renamed = (value: string, { called }: Naming): string =>
  value.replace(/var\(\s*(--[\w-]+)/g, (_, name) => `var(${called.get(name) ?? name}`);

/** The parts of a value the spaces outside its brackets and its strings part. */
export function partsOfValue(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let part = "";
  for (const char of value) {
    if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth++;
    else if (char === ")") depth--;
    if (/\s/.test(char) && depth <= 0 && !quote) {
      if (part) parts.push(part);
      part = "";
    } else part += char;
  }
  return part ? [...parts, part] : parts;
}

/** A value inside a class's brackets, `null` for one a class cannot hold. */
function bracketed(value: string): string | null {
  const said = value.replace(/\s+/g, " ").replace(/\s*,\s*/g, ",");
  if (!isWhole(said) || /[;{}<>`$[\]\\]/.test(said)) return null;
  if (said.includes('"') && said.includes("'")) return null;
  const quoted = said.replaceAll('"', "'");
  // An address and a variable's name keep their underscores; one that holds a blank has no class.
  let written = "";
  let from = 0;
  for (const match of quoted.matchAll(/url\([^)]*(?:\)|$)|--[\w-]+/g)) {
    if (/\s/.test(match[0]) || /^url\([^)]*$/.test(match[0])) return null;
    written += quoted.slice(from, match.index).replaceAll("_", "\\_").replaceAll(" ", "_");
    written += match[0];
    from = match.index + match[0].length;
  }
  return written + quoted.slice(from).replaceAll("_", "\\_").replaceAll(" ", "_");
}

export const plain = ({ property, value }: Declaration): boolean =>
  /^-{0,2}[a-z][\w-]*$/i.test(property) && bracketed(worded(value).value) !== null;

const IMPORTANT = /!\s*important$/i;
/** A value, and whether it has the last word. */
function worded(written: string): Said {
  const value = written.trim();
  const bare = value.replace(IMPORTANT, "").trimEnd();
  return { value: bare, important: bare !== value };
}

const SIDES = ["top", "right", "bottom", "left"] as const;
const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"] as const;
const LINES = new Set(
  "none hidden solid dashed dotted double groove ridge inset outset".split(" "),
);
const isLength = (value: string) => /^(-?[\d.]+[a-z%]*|(calc|clamp|min|max)\(.*\))$/i.test(value);

/** What one to four values say of each side. */
function around(value: string): [string, string, string, string] | null {
  const [top, right = top, bottom = top, left = right, ...more] = partsOfValue(value);
  return top && right && bottom && left && !more.length ? [top, right, bottom, left] : null;
}

/** A shorthand told side by side, so one written after it replaces its side alone. */
function longhands(property: string, value: string, naming: Naming): [string, string][] {
  const sided = /^(margin|padding)$/.exec(property)?.[1];
  const each = (names: readonly string[]) => {
    const four = value.includes("/") ? null : around(value);
    return four ? names.map((name, i): [string, string] => [name, four[i] ?? ""]) : null;
  };
  const alone: [string, string][] = [[property, value]];
  if (sided) return each(SIDES.map((side) => `${sided}-${side}`)) ?? alone;
  if (property === "inset") return each(SIDES) ?? alone;
  if (property === "border-radius")
    return each(CORNERS.map((corner) => `border-${corner}-radius`)) ?? alone;
  const [, edge] = /^border-(width|style|color)$/.exec(property) ?? [];
  if (edge) return each(SIDES.map((side) => `border-${side}-${edge}`)) ?? alone;
  if (property === "gap") {
    const [row, column = row, ...more] = partsOfValue(value);
    return row && column && !more.length
      ? [
          ["row-gap", row],
          ["column-gap", column],
        ]
      : alone;
  }
  const [, axis, along] = /^(margin|padding)-(inline|block)$/.exec(property) ?? [];
  if (axis) {
    const [first = "", last = first] = partsOfValue(value);
    return along === "block"
      ? [
          [`${axis}-top`, first],
          [`${axis}-bottom`, last],
        ]
      : [
          [`${axis}-left`, first],
          [`${axis}-right`, last],
        ];
  }
  const [, side] = /^border(?:-(top|right|bottom|left))?$/.exec(property) ?? [];
  if (property === "border" || side) {
    const parts = partsOfValue(value);
    const style = parts.find((one) => LINES.has(one)) ?? "none";
    const width = parts.find((one) => isLength(one)) ?? "medium";
    const color = parts.find((one) => one !== width && !LINES.has(one)) ?? "currentColor";
    if (parts.length > 3) return alone;
    const sides = side ? [side] : SIDES;
    // A side not drawn has no style nor colour to tell.
    if (style === "none" || style === "hidden" || /^0[a-z]*$/.test(width))
      return sides.map((one): [string, string] => [`border-${one}-width`, "0"]);
    return sides.flatMap((one): [string, string][] => [
      [`border-${one}-width`, width],
      [`border-${one}-style`, style],
      [`border-${one}-color`, color],
    ]);
  }
  if (property === "background") {
    if (value === "none")
      return [
        ["background-color", "transparent"],
        ["background-image", "none"],
      ];
    // Another token's may be an image.
    const token = naming.called.get(ALIAS.exec(value)?.[1] ?? "");
    if (token?.startsWith("--color-") || colorOf(value)) return [["background-color", value]];
  }
  if (property === "font") {
    const [, style, weight, size, leading, family] =
      /^(?:(italic|normal)\s+)?(?:(\d{3}|bold|normal)\s+)?([\d.]+(?:px|r?em)|var\([^)]*\))(?:\s*\/\s*([\d.]+[a-z%]*))?\s+(.+)$/i.exec(
        value,
      ) ?? [];
    if (size && family)
      return [
        ["font-style", style ?? "normal"],
        ["font-weight", weight ?? "400"],
        ["font-size", size],
        ["line-height", leading ?? "normal"],
        ["font-family", family],
      ];
  }
  return alone;
}

/** The properties that say others too. */
const SHORTHANDS =
  /^(flex|font|background|overflow|outline|transition|animation|text-decoration|grid-(row|column|template|area)|margin|padding|border(-(top|right|bottom|left|radius|width|style|color))?)$/;

/** What such a property written later takes the place of beside itself. */
function replaces(property: string, other: string): boolean {
  if (property === "flex") return /^flex-(grow|shrink|basis)$/.test(other);
  if (property === "border") return other.startsWith("border-") && !other.endsWith("radius");
  if (property === "font") return other.startsWith("font-") || other === "line-height";
  return other.startsWith(`${property}-`);
}

interface Said {
  value: string;
  important: boolean;
}
/** Two that touch the same thing are written in the order they were said. */
interface Placed extends Said {
  at: number;
}

/** What an element is given under one variant: each property once, the last word kept. */
export class Look {
  readonly #said = new Map<string, Placed>();
  #at = 0;
  readonly #naming: Naming;
  readonly #spend: Spend;

  constructor(naming: Naming, spend: Spend) {
    this.#naming = naming;
    this.#spend = spend;
  }

  add(property: string, written: string): void {
    const { value: said, important } = worded(written);
    for (const [name, value] of longhands(property, said, this.#naming)) {
      if (this.#said.get(name)?.important && !important) continue;
      this.#dropBeside(name, important);
      this.#said.set(name, { value, important, at: this.#at++ });
    }
  }

  /** What a stronger rule says whatever the state or the width, this one no longer does. */
  yield(property: string, written: string): void {
    const { value, important } = worded(written);
    for (const [name] of longhands(property, value, this.#naming)) {
      if (important || !this.#said.get(name)?.important) this.#said.delete(name);
      this.#dropBeside(name, important);
    }
  }

  /** Takes out what a shorthand says too, but for what has the last word. */
  #dropBeside(name: string, important: boolean): void {
    if (!SHORTHANDS.test(name)) return;
    this.#spend(this.#said.size);
    for (const [other, one] of this.#said)
      if (replaces(name, other) && (important || !one.important)) this.#said.delete(other);
  }

  /** Lines its children up itself: the blanks between them show nothing. */
  get lays(): boolean {
    return /flex|grid/.test(this.#said.get("display")?.value ?? "");
  }

  /** Its classes, and what none can say, as a style of its own. */
  written(): { classes: string[]; style: [string, string][] } {
    const classes: { at: number; name: string }[] = [];
    const style: [string, string][] = [];
    // Told in the order said, whatever is folded first.
    const place = (said: string, { at, important }: Placed) => {
      if (said) classes.push({ at, name: `${said}${important ? "!" : ""}` });
    };
    const left = new Map([...this.#said].sort(([, a], [, b]) => a.at - b.at));
    const naming = this.#naming;
    for (const { names, as } of FOLDED) {
      const [first, ...others] = names.map((name) => left.get(name));
      if (
        !first ||
        !others.every((one) => one?.value === first.value && one.important === first.important)
      )
        continue;
      const one = classOf(as, first.value, naming);
      if (one === null) continue;
      for (const name of names) left.delete(name);
      place(one, first);
    }
    for (const [property, said] of left) {
      const one = classOf(property, said.value, naming);
      if (one === null) style.push([property, renamed(said.value, naming)]);
      else place(one, said);
    }
    return { classes: classes.sort((a, b) => a.at - b.at).map(({ name }) => name), style };
  }
}

/** Sides that say the same, told once; the widest first. */
const FOLDED: readonly { names: readonly string[]; as: string }[] = [
  ...["margin", "padding"].flatMap((one) => [
    { names: SIDES.map((side) => `${one}-${side}`), as: one },
    { names: [`${one}-top`, `${one}-bottom`], as: `${one}-block` },
    { names: [`${one}-left`, `${one}-right`], as: `${one}-inline` },
  ]),
  { names: SIDES, as: "inset" },
  { names: CORNERS.map((corner) => `border-${corner}-radius`), as: "border-radius" },
  ...["width", "style", "color"].map((edge) => ({
    names: SIDES.map((side) => `border-${side}-${edge}`),
    as: `border-${edge}`,
  })),
  { names: ["row-gap", "column-gap"], as: "gap" },
  { names: ["width", "height"], as: "size" },
];

const COLORS: Readonly<Record<string, string>> = {
  color: "text",
  "background-color": "bg",
  "border-color": "border",
  "border-top-color": "border-t",
  "border-right-color": "border-r",
  "border-bottom-color": "border-b",
  "border-left-color": "border-l",
  "outline-color": "outline",
  "text-decoration-color": "decoration",
  "caret-color": "caret",
  "accent-color": "accent",
  fill: "fill",
  stroke: "stroke",
};

const MEASURES: Readonly<Record<string, string>> = {
  size: "size",
  width: "w",
  height: "h",
  "min-width": "min-w",
  "min-height": "min-h",
  "max-width": "max-w",
  "max-height": "max-h",
  gap: "gap",
  "row-gap": "gap-y",
  "column-gap": "gap-x",
  margin: "m",
  "margin-block": "my",
  "margin-inline": "mx",
  "margin-top": "mt",
  "margin-right": "mr",
  "margin-bottom": "mb",
  "margin-left": "ml",
  padding: "p",
  "padding-block": "py",
  "padding-inline": "px",
  "padding-top": "pt",
  "padding-right": "pr",
  "padding-bottom": "pb",
  "padding-left": "pl",
  inset: "inset",
  top: "top",
  right: "right",
  bottom: "bottom",
  left: "left",
};

const RADII: Readonly<Record<string, string>> = {
  "border-radius": "rounded",
  "border-top-left-radius": "rounded-tl",
  "border-top-right-radius": "rounded-tr",
  "border-bottom-right-radius": "rounded-br",
  "border-bottom-left-radius": "rounded-bl",
};

const WIDTHS: Readonly<Record<string, string>> = {
  "border-width": "border",
  "border-top-width": "border-t",
  "border-right-width": "border-r",
  "border-bottom-width": "border-b",
  "border-left-width": "border-l",
};

/** Whole declarations Tailwind has a word for. */
const WORDS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    "display flex": "flex",
    "display grid": "grid",
    "display block": "block",
    "display inline": "inline",
    "display inline-block": "inline-block",
    "display inline-flex": "inline-flex",
    "display inline-grid": "inline-grid",
    "display contents": "contents",
    "display none": "hidden",
    "flex-direction column": "flex-col",
    "flex-direction row": "flex-row",
    "flex-direction column-reverse": "flex-col-reverse",
    "flex-direction row-reverse": "flex-row-reverse",
    "flex-wrap wrap": "flex-wrap",
    "flex-wrap nowrap": "flex-nowrap",
    "flex 1": "flex-1",
    "flex none": "flex-none",
    "flex auto": "flex-auto",
    "flex-shrink 0": "shrink-0",
    "flex-grow 1": "grow",
    "align-items center": "items-center",
    "align-items flex-start": "items-start",
    "align-items flex-end": "items-end",
    "align-items baseline": "items-baseline",
    "align-items stretch": "items-stretch",
    "justify-content center": "justify-center",
    "justify-content flex-start": "justify-start",
    "justify-content flex-end": "justify-end",
    "justify-content space-between": "justify-between",
    "justify-content space-around": "justify-around",
    "justify-content space-evenly": "justify-evenly",
    "align-self center": "self-center",
    "align-self flex-start": "self-start",
    "align-self flex-end": "self-end",
    "align-self stretch": "self-stretch",
    "place-items center": "place-items-center",
    "position relative": "relative",
    "position absolute": "absolute",
    "position fixed": "fixed",
    "position sticky": "sticky",
    "position static": "static",
    "overflow hidden": "overflow-hidden",
    "overflow auto": "overflow-auto",
    "overflow scroll": "overflow-scroll",
    "overflow visible": "overflow-visible",
    "overflow-x auto": "overflow-x-auto",
    "overflow-y auto": "overflow-y-auto",
    "text-align left": "text-left",
    "text-align center": "text-center",
    "text-align right": "text-right",
    "text-transform uppercase": "uppercase",
    "text-transform none": "normal-case",
    "text-decoration none": "no-underline",
    "text-decoration underline": "underline",
    "text-decoration line-through": "line-through",
    "text-overflow ellipsis": "text-ellipsis",
    "text-wrap balance": "text-balance",
    "text-wrap pretty": "text-pretty",
    "white-space nowrap": "whitespace-nowrap",
    "white-space normal": "whitespace-normal",
    "white-space pre-wrap": "whitespace-pre-wrap",
    "font-style italic": "italic",
    "font-style normal": "not-italic",
    "font-weight 300": "font-light",
    "font-weight 400": "font-normal",
    "font-weight normal": "font-normal",
    "font-weight 500": "font-medium",
    "font-weight 600": "font-semibold",
    "font-weight 700": "font-bold",
    "font-weight bold": "font-bold",
    "font-weight 800": "font-extrabold",
    "font-weight 900": "font-black",
    "line-height 1": "leading-none",
    "object-fit cover": "object-cover",
    "object-fit contain": "object-contain",
    "cursor pointer": "cursor-pointer",
    "pointer-events none": "pointer-events-none",
    "user-select none": "select-none",
    "list-style none": "list-none",
    "box-shadow none": "shadow-none",
    "box-sizing content-box": "box-content",
    // The reset's own.
    "box-sizing border-box": "",
    "background-image none": "bg-none",
    "border-style none": "border-none",
    "border-style dashed": "border-dashed",
    "border-style dotted": "border-dotted",
    "font-variant-numeric tabular-nums": "tabular-nums",
    // Written by the reset already.
    "border-style solid": "",
    "border-top-style solid": "",
    "border-right-style solid": "",
    "border-bottom-style solid": "",
    "border-left-style solid": "",
  }),
);

const spaced = (value: string): string | null => {
  const [, pixels, rems] = /^(?:(\d+(?:\.\d+)?)px|(\d+(?:\.\d+)?)rem)$/.exec(value) ?? [];
  if (/^0(px|r?em|%)?$/.test(value)) return "0";
  if (value === "1px") return "px";
  const steps = pixels ? Number(pixels) / 4 : rems ? Number(rems) * 4 : Number.NaN;
  return Number.isInteger(steps * 2) ? String(steps) : null;
};

/** One declaration's class: empty for what needs none, `null` for what no class can hold. */
function classOf(property: string, value: string, naming: Naming): string | null {
  const word = WORDS.get(`${property} ${value.toLowerCase()}`);
  if (word !== undefined) return word;
  const token = ALIAS.exec(value)?.[1] ?? "";
  /** The token that says it, by its name or by what it is worth, as this kind of class ends. */
  const said = (space: string, standing: string): string | null => {
    const called = naming.called.get(token || (naming.standing.get(standing) ?? ""));
    return called?.startsWith(`--${space}-`) ? called.slice(space.length + 3) : null;
  };
  const inside = bracketed(renamed(value, naming));
  if (inside === null) return null;
  const pixels = /^(\d+(?:\.\d+)?)px$/.exec(value)?.[1];
  const sized = pixels ? String(Number(pixels)) : "";

  const colored = COLORS[property];
  if (colored) {
    const color = colorOf(value);
    const name = said("color", color?.alpha === 1 ? `color ${color.hex}` : "");
    if (name) return `${colored}-${name}`;
    if (/^(transparent|inherit)$/i.test(value)) return `${colored}-${value.toLowerCase()}`;
    if (color?.alpha === 1 && /^#(f{6}|0{6})$/.test(color.hex))
      return `${colored}-${color.hex === "#ffffff" ? "white" : "black"}`;
    if (/^currentcolor$/i.test(value)) return `${colored}-current`;
    if (value === "none") return `${colored}-none`;
    return /^#|^(rgba?|hsla?|oklch|oklab)\(/i.test(value)
      ? `${colored}-[${inside}]`
      : `${colored}-[color:${inside}]`;
  }
  const measured = MEASURES[property];
  if (measured) {
    const minus = /^-[\d.]/.test(value) ? "-" : "";
    const length = value.slice(minus.length);
    const name = said("spacing", minus ? "" : `spacing ${sized}`) ?? spaced(length);
    if (name) return `${minus}${measured}-${name}`;
    if (value === "auto") return `${measured}-auto`;
    if (value === "100%") return `${measured}-full`;
    if (value === "fit-content") return `${measured}-fit`;
    if (value === "100vh" && measured.endsWith("h")) return `${measured}-screen`;
    if (value === "none" && measured.startsWith("max")) return `${measured}-none`;
    return `${measured}-[${inside}]`;
  }
  const rounded = RADII[property];
  if (rounded) {
    const name = said("radius", `radius ${sized}`);
    if (name) return `${rounded}-${name}`;
    if (/^0(px|%)?$/.test(value)) return `${rounded}-none`;
    return Number(pixels) >= 999 ? `${rounded}-full` : `${rounded}-[${inside}]`;
  }
  const drawn = WIDTHS[property];
  if (drawn) {
    if (value === "1px") return drawn;
    return /^\d+px$/.test(value) || value === "0"
      ? `${drawn}-${Number.parseInt(value, 10)}`
      : `${drawn}-[length:${inside}]`;
  }
  if (property === "font-size") {
    const name = said("text", `size ${sized}`);
    return name ? `text-${name}` : isLength(value) ? `text-[${inside}]` : `text-[length:${inside}]`;
  }
  if (property === "font-family") {
    const name = said("font", `font ${value}`);
    if (name) return `font-${name}`;
  }
  if (property === "box-shadow") {
    const name = said("shadow", `shadow ${value}`);
    return name ? `shadow-${name}` : `shadow-[${inside}]`;
  }
  if (property === "font-weight" && /^\d+$/.test(value)) return `font-[${value}]`;
  if (property === "line-height" && isLength(value)) return `leading-[${inside}]`;
  if (property === "letter-spacing" && isLength(value)) return `tracking-[${inside}]`;
  if (property === "opacity" && /^(0|1|0?\.\d{1,2})$/.test(value))
    return `opacity-${Math.round(Number(value) * 100)}`;
  if (property === "z-index" && /^\d+$/.test(value)) return `z-${value}`;
  if (property === "aspect-ratio") return `aspect-[${inside.replace(/_?\/_?/, "/")}]`;
  if (property === "grid-template-columns") {
    const [, count] = /^repeat\(\s*(\d+)\s*,\s*minmax\(0,\s*1fr\)\s*\)$/.exec(value) ?? [];
    return count ? `grid-cols-${count}` : `grid-cols-[${inside}]`;
  }
  return `[${naming.called.get(property) ?? property}:${inside}]`;
}

/** The sheet's tokens as a Tailwind 4 theme, each theme's values after it. */
export function themeCss(css: string, tokens: readonly SheetToken[]): string {
  const naming = namingOf(tokens);
  const line = (name: string, written: string) => {
    const value = written.replace(/\s+/g, " ");
    return isWhole(value)
      ? [`  ${naming.called.get(name) ?? name}: ${renamed(value, naming)};`]
      : [];
  };
  const block = (head: string, lines: readonly string[]) =>
    lines.length ? [`${head} {\n${lines.join("\n")}\n}`] : [];
  // A theme a sheet asks of the browser is asked of it again.
  const asked = new Set<string>();
  const worn = new Set<string>();
  for (const one of declarationsIn(css)) {
    for (const theme of themesOf(one))
      if (theme) (one.within.length === 2 ? asked : worn).add(theme);
  }
  const themed = (theme: string) =>
    tokens.flatMap((token) => {
      const value = under(token, theme);
      return value ? line(token.name, value) : [];
    });
  return `${[
    ...block(
      "@theme",
      tokens.flatMap(({ name, value }) => (naming.called.has(name) ? line(name, value) : [])),
    ),
    ...block(
      ":root",
      tokens.flatMap(({ name, value }) =>
        naming.called.has(name) || !value ? [] : line(name, value),
      ),
    ),
    ...[...asked].flatMap((theme) =>
      block(`@media (prefers-color-scheme: ${theme}) {\n:root`, themed(theme)).map(
        (text) => `${text}\n}`,
      ),
    ),
    ...[...worn].flatMap((theme) => block(`[data-theme="${theme}"]`, themed(theme))),
  ].join("\n\n")}\n`;
}

/** The sheet's tokens as data. */
export function tokensJson(tokens: readonly SheetToken[]): string {
  const kinds = kindsOf(tokens);
  return `${JSON.stringify(
    Object.fromEntries(
      tokens.map(({ name, value, themes }) => [
        name.slice(2),
        { kind: kinds.get(name) ?? "other", value, themes },
      ]),
    ),
    null,
    2,
  )}\n`;
}
