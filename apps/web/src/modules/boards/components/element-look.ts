import { STYLE_PROPERTIES, type StyleProperty } from "@app/types/modules/screens/enums";

/**
 * What a screen's file and the project's sheet say of an element's look, read as text (BRD-57): the
 * file is parsed apart and never put in the page, so nothing of it runs or loads. The values stay as
 * written, so a variable is told from a number; what a script sets is not known.
 */

export type Look = Readonly<Partial<Record<StyleProperty, string>>>;

interface Rule {
  selector: string;
  style: CSSStyleDeclaration;
  weight: number;
}

/** The properties a text takes from what holds it. */
const INHERITED: ReadonlySet<StyleProperty> = new Set([
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
]);

/** Cut at the top level, never in a parenthesis or a string. */
function split(text: string, at: RegExp): string[] {
  const pieces: string[] = [];
  let depth = 0;
  let quote = "";
  let piece = "";
  for (const letter of text) {
    if (quote) quote = letter === quote ? "" : quote;
    else if (letter === '"' || letter === "'") quote = letter;
    else if (letter === "(" || letter === "[") depth++;
    else if (letter === ")" || letter === "]") depth--;
    if (!quote && depth === 0 && at.test(letter)) {
      if (piece.trim()) pieces.push(piece.trim());
      piece = "";
    } else piece += letter;
  }
  if (piece.trim()) pieces.push(piece.trim());
  return pieces;
}

/** A selector's weight, its ids before its classes before its tags. */
function weightOf(selector: string): number {
  const bare = selector.replace(/:where\([^)]*\)/g, "").replace(/:(?:is|not|has)\(/g, " (");
  const count = (what: RegExp) => bare.match(what)?.length ?? 0;
  const classes = count(/\.[\w-]+|\[[^\]]*\]|(?<!:):(?!:)[\w-]+/g);
  return count(/#[\w-]+/g) * 10_000 + classes * 100 + count(/(?<![\w.#:[-])[a-z][\w-]*/gi);
}

/** A width of the queries, in pixels. */
const px = (size: string) => Number.parseFloat(size) * (size.endsWith("px") ? 1 : 16);

const COMPARED: Readonly<Record<string, (one: number, other: number) => boolean>> = {
  "<": (one, other) => one < other,
  "<=": (one, other) => one <= other,
  ">": (one, other) => one > other,
  ">=": (one, other) => one >= other,
};

/** A range of widths, `40rem <= width < 64rem`, either end alone. */
const RANGE = /^(?:([\d.]+(?:px|r?em))\s*([<>]=?)\s*)?width(?:\s*([<>]=?)\s*([\d.]+(?:px|r?em)))?$/;

/** Whether a media query holds on a computer in light, at the screen's own width. */
export function holds(query: string, width: number): boolean {
  return split(query, /,/).some((one) => {
    if (/\bnot\b|\bprint\b/.test(one)) return false;
    return [...one.matchAll(/\(([^)]*)\)/g)].every(([, feature = ""]) => {
      const range = feature
        .trim()
        .replace(/^min-width\s*:/, "width >=")
        .replace(/^max-width\s*:/, "width <=");
      const [, from = "", over = "", under = "", to = ""] = RANGE.exec(range) ?? [];
      if (!over && !under) return /prefers-color-scheme\s*:\s*light/.test(feature);
      return (
        (COMPARED[over]?.(px(from), width) ?? true) && (COMPARED[under]?.(width, px(to)) ?? true)
      );
    });
  });
}

function rulesOf(css: string, width: number): Rule[] {
  const sheet = new CSSStyleSheet();
  try {
    sheet.replaceSync(css);
  } catch {
    return [];
  }
  const rules: Rule[] = [];
  const add = (list: CSSRuleList) => {
    for (const rule of list) {
      if (rule instanceof CSSStyleRule)
        for (const selector of split(rule.selectorText, /,/))
          rules.push({ selector, style: rule.style, weight: weightOf(selector) });
      else if (rule instanceof CSSMediaRule) {
        if (holds(rule.conditionText, width)) add(rule.cssRules);
      } else if ("cssRules" in rule && !(rule instanceof CSSKeyframesRule))
        add((rule as CSSGroupingRule).cssRules);
    }
  };
  add(sheet.cssRules);
  return rules;
}

/** What a shorthand holding a variable says of one of its sides: the browser leaves those empty. */
function fromShorthand(style: CSSStyleDeclaration, property: StyleProperty): string {
  if (property === "background-color") {
    const whole = style.getPropertyValue("background");
    return split(whole, /\s/).length === 1 ? whole : "";
  }
  const side = ["padding-top", "padding-right", "padding-bottom", "padding-left"].indexOf(property);
  if (side < 0) return "";
  const sides = split(style.getPropertyValue("padding"), /\s/);
  return sides[side] ?? sides[side - 2] ?? sides[0] ?? "";
}

const said = (style: CSSStyleDeclaration, property: StyleProperty) =>
  (style.getPropertyValue(property) || fromShorthand(style, property)).trim();

function matches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

/** A screen's file read once for its elements: each by its place, its look as its sheets say it. */
export class ScreenLook {
  readonly #document: Document;
  readonly #rules: readonly Rule[];
  readonly #own = new WeakMap<Element, Look>();

  /** `variables`: the project's sheet, read where the file links it; `width`: the screen's. */
  constructor(html: string, variables: string, width: number) {
    this.#document = new DOMParser().parseFromString(html, "text/html");
    this.#rules = [
      ...this.#document.querySelectorAll('style, link[rel="stylesheet"][href$="variables.css"]'),
    ].flatMap((sheet) =>
      rulesOf(sheet.tagName === "STYLE" ? (sheet.textContent ?? "") : variables, width),
    );
  }

  at(place: number): Element | null {
    return this.#document.querySelector(`[data-cb-at="${place}"]`);
  }

  /** What its rules and its own style say, the strongest and then the last heard. */
  #ownOf(element: Element): Look {
    const known = this.#own.get(element);
    if (known) return known;
    const found = this.#rules.filter((rule) => matches(element, rule.selector));
    const inline = (element as HTMLElement).style;
    const heard = [...found].sort((a, b) => a.weight - b.weight).map((rule) => rule.style);
    if (inline) heard.push(inline);
    const look: Partial<Record<StyleProperty, string>> = {};
    const important = new Set<StyleProperty>();
    for (const style of heard)
      for (const property of STYLE_PROPERTIES) {
        const value = said(style, property);
        if (!value) continue;
        const strong = style.getPropertyPriority(property) === "important";
        if (important.has(property) && !strong) continue;
        look[property] = value;
        if (strong) important.add(property);
      }
    this.#own.set(element, look);
    return look;
  }

  look(element: Element): Look {
    const look: Partial<Record<StyleProperty, string>> = { ...this.#ownOf(element) };
    for (let above = element.parentElement; above; above = above.parentElement) {
      const held = this.#ownOf(above);
      for (const property of INHERITED) {
        look[property] ??= held[property];
        if (look[property] === "inherit") look[property] = held[property];
      }
    }
    return look;
  }
}

/** What the file wrote: what the API marks, and what it counts unmarked; what the parser adds is neither. */
const WRITTEN = "[data-cb-at], title, meta, link, style, script, base, noscript, template";

/** The elements it holds that the file wrote, itself among them, as the API counts places. */
export function sizeOf(element: Element): number {
  const count = (root: ParentNode): number =>
    [...root.querySelectorAll(WRITTEN)].reduce(
      (sum, one) => sum + 1 + (one instanceof HTMLTemplateElement ? count(one.content) : 0),
      0,
    );
  return count(element) + 1;
}

/** Its words when it holds nothing else, `null` when another element is among them. */
export const wordsOf = (element: Element): string | null =>
  element.childElementCount === 0 ? (element.textContent ?? "").replace(/\s+/g, " ").trim() : null;
