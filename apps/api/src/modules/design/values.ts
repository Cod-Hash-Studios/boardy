import type { DesignKind } from "@app/types/modules/design/enums";
import { type Color, colorOf } from "./color";
import { type Declaration, declarationsOf } from "./css";

/** One value a file writes in full where a token could stand. */
export interface Value {
  kind: DesignKind;
  /** What it is compared by, whatever way it is written: `#10241b`, `14`. */
  key: string;
  /** Its opacity, a colour's alone. */
  alpha: number;
  start: number;
  end: number;
}

/** The properties a colour stands in; elsewhere `tan` or `red` is a name. */
const COLORED =
  /^(--.*|.*color|background|background-image|(mask|border)(-.*)?|outline|fill|stroke|(box|text)-shadow|(backdrop-)?filter|column-rule|text-decoration|text-emphasis|-webkit-text-stroke)$/;

const PIECES =
  /"[^"]*"|'[^']*'|url\((?:"[^"]*"|'[^']*'|[^()"'])*\)|var\(\s*--[\w-]+|(?<!&)#[0-9a-f]{3,8}(?![\w-])|(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch)\([^()]*\)|[a-z_-][\w-]*/gi;

/** Another browser's own function: ours drops the declaration as it reads it, unless it names a token. */
const FOREIGN = /(?<![\w-])-(moz|o|ms)-[\w-]+\(/i;

function colorsIn(value: string): { color: Color; start: number; end: number }[] {
  if (FOREIGN.test(value)) return [];
  return [...value.matchAll(PIECES)].flatMap((match) => {
    const [written] = match;
    if (/^["']|^url\(|^var\(|^(transparent|currentcolor)$/i.test(written)) return [];
    const color = colorOf(written);
    return color ? [{ color, start: match.index, end: match.index + written.length }] : [];
  });
}

const PIXELS = /(?<![\w.#+-])(\d+(?:\.\d+)?|\.\d+)px(?![\w-])/gi;
const RADIUS = /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/;

/** The lengths a declaration holds that a token of `kind` could take; 0 names no choice. */
function lengthsIn({ property, value }: Declaration): Value[] {
  const kind = RADIUS.test(property)
    ? "radius"
    : property === "font-size" || property === "font"
      ? "size"
      : null;
  // One computed by the page (`clamp()`, `calc()`) follows its window: no step of a scale.
  if (!kind || value.includes("(")) return [];
  // In `font`, what follows the slash is the line's height.
  const all = [...(kind === "size" ? value.replace(/\/.*/s, "") : value).matchAll(PIXELS)];
  return (kind === "size" ? all.slice(0, 1) : all).flatMap((match) => {
    const pixels = Number(match[1]);
    return pixels === 0
      ? []
      : [
          {
            kind,
            key: String(pixels),
            alpha: 1,
            start: match.index,
            end: match.index + match[0].length,
          },
        ];
  });
}

/** What a declaration writes in full, placed in the file, in the order written. */
export function valuesIn(declaration: Declaration): Value[] {
  const { property, value, at } = declaration;
  const colors = COLORED.test(property)
    ? colorsIn(value).map(
        ({ color, start, end }): Value => ({
          kind: "color",
          key: color.hex,
          alpha: color.alpha,
          start,
          end,
        }),
      )
    : [];
  return [...colors, ...lengthsIn(declaration)]
    .map((one) => ({ ...one, start: at + one.start, end: at + one.end }))
    .sort((a, b) => a.start - b.start);
}

/** Every such value of a screen or a part, in the order written. */
export const valuesOf = (html: string): Value[] => declarationsOf(html).flatMap(valuesIn);
