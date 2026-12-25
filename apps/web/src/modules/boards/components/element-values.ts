import type { StyleProperty } from "@app/types/modules/screens/enums";
import { isStyleValue } from "@app/types/modules/screens/inputs";
import { hexOf } from "@/lib/color";
import { nameIn, short, type Token, worthOf } from "@/lib/tokens";

/** A value of an element's look against the project's variables, and what a person types (BRD-57, BRD-60). */

/** The variables that may be a property's value. */
const PROPERTIES_OF: Partial<Record<Token["kind"], readonly StyleProperty[]>> = {
  color: ["color", "background-color"],
  font: ["font-family"],
  size: ["font-size"],
  spacing: ["gap", "padding-top", "padding-right", "padding-bottom", "padding-left"],
  radius: ["border-radius"],
};

export const tokensFor = (property: StyleProperty, tokens: readonly Token[]) =>
  tokens.filter((token) => PROPERTIES_OF[token.kind]?.includes(property));

type Rgb = readonly [number, number, number];
/** An opaque colour's channels, as a file writes it most: a hexadecimal, or `rgb()`. */
function channels(value: string): Rgb | null {
  const hex = hexOf(value);
  if (hex && value.trim().startsWith("#")) {
    const whole = Number.parseInt(hex.slice(1), 16);
    return [(whole >> 16) & 255, (whole >> 8) & 255, whole & 255];
  }
  const rgb = /^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/.exec(value.trim());
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** A value as the panel writes it: an opaque colour in hexadecimal, however the file says it. */
export function written(value: string): string {
  const rgb = channels(value);
  return rgb ? `#${rgb.map((one) => one.toString(16).padStart(2, "0")).join("")}` : value;
}

export interface Measure {
  number: number;
  unit: string;
}
function measureIn(value: string): Measure | null {
  const [, number, unit = ""] = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(value.trim()) ?? [];
  return number === undefined ? null : { number: Number(number), unit };
}
/** What a bare number is of: a line's height counts lines, all else is a length, `0` too. */
const unitOf = (property: StyleProperty) => (property === "line-height" ? "" : "px");
/** A property's value as a number a gesture moves. */
export function measureOf(property: StyleProperty, value: string): Measure | null {
  const measure = measureIn(value);
  return measure && { ...measure, unit: measure.unit || unitOf(property) };
}
const pixels = (value: string): number | null => {
  const measure = measureIn(value);
  if (!measure) return null;
  if (measure.unit === "px") return measure.number;
  return measure.unit === "rem" ? measure.number * 16 : null;
};

/** How far two values may be for one to be offered in the other's place. */
const FAR = { color: 48, length: 0.25 };

/** From 0, the same, to 1 excluded, the farthest offered; `null` past it or for what does not compare. */
function apart(a: string, b: string): number | null {
  const [one, other] = [channels(a), channels(b)];
  if (one && other) {
    const far = Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]) / FAR.color;
    return far < 1 ? far : null;
  }
  const [long, longer] = [pixels(a), pixels(b)];
  if (long !== null && longer !== null) {
    if (long === longer) return 0;
    const far = Math.abs(long - longer) / Math.max(Math.abs(long), Math.abs(longer)) / FAR.length;
    return far < 1 ? far : null;
  }
  const face = (text: string) =>
    text
      .replace(/["']/g, "")
      .replace(/\s*,\s*/g, ",")
      .toLowerCase();
  return face(a) === face(b) ? 0 : null;
}

export type Standing =
  /** One of the project's variables. */
  | { is: "token"; name: string }
  /** Written in full though the project has variables for it, the closest offered in its place. */
  | { is: "loose"; closest: Token | null }
  /** Nothing to say of it: a word of CSS, or a property the project has no variable for. */
  | { is: "free" };

export function standingOf(
  property: StyleProperty,
  value: string,
  tokens: readonly Token[],
): Standing {
  const name = nameIn(value);
  if (name) return { is: "token", name };
  const fit = tokensFor(property, tokens);
  const full = channels(value) !== null || (pixels(value) ?? 0) !== 0;
  const face = property === "font-family" && !/^(?:inherit|initial|unset)$/.test(value);
  if (fit.length === 0 || !(full || face)) return { is: "free" };
  let closest: Token | null = null;
  let least = 1;
  for (const token of fit) {
    const far = apart(value, worthOf(token, tokens) ?? "");
    if (far !== null && far < least) {
      least = far;
      closest = token;
    }
  }
  return { is: "loose", closest };
}

/** A sum a person types, `16*2` or `(8 + 4) / 2`: numbers and the four operations, nothing run. */
function summed(text: string): number | null {
  const parts = text.replace(/,/g, ".").match(/\d*\.?\d+|[-+*/()]/g) ?? [];
  if (parts.join("") !== text.replace(/,/g, ".").replace(/\s/g, "")) return null;
  let at = 0;
  const one = (): number => {
    const part = parts[at++];
    if (part === "-") return -one();
    if (part === "(") {
      const inside = sum();
      return parts[at++] === ")" ? inside : Number.NaN;
    }
    return part === undefined ? Number.NaN : Number(part);
  };
  const product = (): number => {
    let value = one();
    while (parts[at] === "*" || parts[at] === "/")
      value = parts[at++] === "*" ? value * one() : value / one();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (parts[at] === "+" || parts[at] === "-")
      value = parts[at++] === "+" ? value + product() : value - product();
    return value;
  };
  const value = sum();
  return at === parts.length && Number.isFinite(value) ? value : null;
}

const rounded = (value: number) => String(Math.round(value * 100) / 100);

/**
 * What a person typed as a length: a sum in the unit it ends with, else in the unit the value had;
 * a word of CSS or a variable as written. `null` for what is no value.
 */
export function lengthTyped(typed: string, unit: string): string | null {
  const text = typed.trim();
  const [, sum = "", own] = /^([\d\s.,+\-*/()]+?)\s*(px|rem|em|%|vw|vh|ch)?$/i.exec(text) ?? [];
  if (!sum) return /^(?:auto|none|normal|[a-z]+-content)$/.test(text) || nameIn(text) ? text : null;
  const value = summed(sum);
  return value === null ? null : `${rounded(value)}${own?.toLowerCase() ?? unit}`;
}

/** What a person typed as a property's value, a variable by its name; `null` for what is none. */
export function readTyped(
  property: StyleProperty,
  typed: string,
  /** What it is worth now, whose unit a bare number takes. */
  now: string | undefined,
  tokens: readonly Token[],
): string | null {
  const token = tokensFor(property, tokens).find(
    ({ name }) => name === typed || short(name) === typed,
  );
  if (token) return `var(${token.name})`;
  if (property === "font-family") return isStyleValue(typed) ? typed : null;
  if (property === "color" || property === "background-color")
    return hexOf(typed) ?? (/^(?:transparent|currentcolor)$/i.test(typed) ? typed : null);
  return lengthTyped(typed, measureOf(property, now ?? "")?.unit ?? unitOf(property));
}

/** A step of a drag or of an arrow key: one unit, or a sixteenth of the units that count in letters. */
export function stepped(value: Measure, steps: number, least: number): string {
  const step =
    /^(?:r?em)$/.test(value.unit) || (value.unit === "" && value.number < 10) ? 1 / 16 : 1;
  return `${rounded(Math.max(least, value.number + steps * step))}${value.unit}`;
}
