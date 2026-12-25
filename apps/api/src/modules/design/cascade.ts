import { AppError } from "../../common/errors";
import type { Declaration } from "./css";

/**
 * Which of a file's rules reach which element, for the code a developer is given (`./react.ts`). What
 * an element alone cannot say (`.a:hover .b`, `.a + .b`, `@supports`) is no rule here: it stays CSS.
 */

export interface Styled {
  tag: string;
  id: string;
  classes: ReadonlySet<string>;
  attributes: ReadonlyMap<string, string>;
  parent: Styled | null;
  /** A component's one element, whose settings are its attributes. */
  bears: boolean;
}

interface Compound {
  tag: string | null;
  ids: string[];
  classes: string[];
  attributes: { name: string; value: string | null }[];
  /** It stands right inside the one before. */
  child: boolean;
}

export interface Rule {
  compounds: Compound[];
  /** Tailwind's own prefix: `hover:`, `max-[600px]:data-[variante=discret]:`; empty for none. */
  variant: string;
  /** Its classes, ids and tags, weighed as a browser does. */
  weight: number;
  declarations: Declaration[];
  /** What giving them to an element costs. */
  cost: number;
}

export interface Sheet {
  rules: Rule[];
  /** What stays CSS, each stretch under what holds it. */
  kept: { within: readonly string[]; declarations: Declaration[] }[];
}

const PSEUDOS: Readonly<Record<string, string>> = {
  hover: "hover",
  focus: "focus",
  "focus-visible": "focus-visible",
  "focus-within": "focus-within",
  active: "active",
  disabled: "disabled",
  checked: "checked",
  "first-child": "first",
  "last-child": "last",
  before: "before",
  after: "after",
  placeholder: "placeholder",
};
/** States a browser shows by itself: a component that draws them still needs no word for it. */
export const NATIVE_STATES: ReadonlySet<string> = new Set([
  "hover",
  "focus",
  "focus-visible",
  "active",
]);

const PART =
  /(\*|[a-z][a-z0-9-]*)|\.([\w-]+)|#([\w-]+)|\[\s*([\w-]+)\s*(?:=\s*(?:"([^"\]]*)"|'([^'\]]*)'|([\w-]+))\s*)?\]|::?([a-z-]+)(?!\()/iy;

/** A selector read, `null` for one an element alone cannot answer, `"shown"` for a state drawn still. */
function selectorOf(
  selector: string,
  settings: ReadonlySet<string>,
): (Pick<Rule, "compounds" | "weight"> & { variants: string[] }) | null | "shown" {
  const compounds: Compound[] = [];
  const variants: string[] = [];
  let weight = 0;
  let at = 0;
  let child = false;
  while (at < selector.length) {
    const one: Compound = { tag: null, ids: [], classes: [], attributes: [], child };
    const start = at;
    let last = false;
    PART.lastIndex = at;
    for (let match = PART.exec(selector); match; match = PART.exec(selector)) {
      const [, tag, name, id, attribute, quoted, single, bare, pseudo] = match;
      // A tag's name opens its compound.
      if (tag && match.index !== start) return null;
      at = PART.lastIndex;
      if (tag) {
        one.tag = tag === "*" ? null : tag.toLowerCase();
        weight += tag === "*" ? 0 : 1;
      } else if (name) one.classes.push(name);
      else if (id) one.ids.push(id);
      else if (attribute) {
        const value = quoted ?? single ?? bare ?? null;
        const setting = attribute.toLowerCase();
        // A theme is the page's to wear, not an element's.
        if (setting === "data-theme") return null;
        if (settings.has(setting)) {
          if (value === null || !/^[\w-]+$/.test(value)) return null;
          if (setting === "data-state" && NATIVE_STATES.has(value)) return "shown";
          variants.push(`data-[${setting.slice("data-".length)}=${value}]`);
          last = true;
          weight += 1000;
        } else one.attributes.push({ name: setting, value });
      } else if (pseudo) {
        const root = pseudo === "root" && match[0] === ":root";
        const variant = PSEUDOS[pseudo];
        if (root) one.tag = "html";
        else if (variant) {
          variants.push(variant);
          last = true;
        } else return null;
        weight += 1000;
      }
    }
    if (at === start) return null;
    weight += one.ids.length * 1_000_000 + (one.classes.length + one.attributes.length) * 1000;
    compounds.push(one);
    if (at === selector.length) break;
    const between = /\s*(>?)\s*/y;
    between.lastIndex = at;
    const joined = between.exec(selector);
    if (!joined?.[0] || last) return null;
    child = joined[1] === ">";
    at = between.lastIndex;
  }
  return compounds.length ? { compounds, weight, variants } : null;
}

/** A width or a scheme as Tailwind says it, `null` for any other condition. */
function mediaOf(condition: string): string | null {
  const width =
    /^@media\s*(?:screen\s+and\s*)?\(\s*(min|max)-width\s*:\s*([\d.]+(?:px|r?em))\s*\)$/i;
  const [, side, length] = width.exec(condition) ?? [];
  if (side) return `${side.toLowerCase()}-[${length}]`;
  if (/^@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)$/i.test(condition))
    return "motion-reduce";
  return null;
}

/** The comparisons one file is given: a file is untrusted, and one written to be slow is refused. */
const MOST = 3_000_000;
export type Spend = (steps?: number) => void;

/** What the reading of one file may cost in all. */
export function budget(): Spend {
  let spent = 0;
  return (steps = 1) => {
    spent += steps;
    if (spent > MOST)
      throw new AppError(
        "This file is too large to be given whole as code: ask for one of its elements",
        "VALIDATION_ERROR",
      );
  };
}

/** A selector list's own selectors: a comma inside brackets parts none. */
function listed(selectors: string): string[] {
  const found: string[] = [];
  let depth = 0;
  let from = 0;
  const part = (to: number) => {
    const one = selectors.slice(from, to).trim().replace(/\s+/g, " ");
    if (one) found.push(one);
    from = to + 1;
  };
  for (let at = 0; at < selectors.length; at++) {
    const char = selectors[at];
    if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth = Math.max(0, depth - 1);
    else if (char === "," && depth === 0) part(at);
  }
  part(selectors.length);
  return found;
}

/** What a browser alone reads: another (`@plugin`, `@config`) would run in the developer's own build. */
const AT_RULES =
  /^@(?:media|supports|container|layer|scope|starting-style|font-face|property|(?:-webkit-)?keyframes)\b/i;
const foreign = (one: string) => one.startsWith("@") && !AT_RULES.test(one);

/** What Tailwind's own reset says already. */
const RESET = new Set(["box-sizing border-box", "margin 0", "padding 0"]);

/**
 * The rules of some CSS, in the order written. `settings` are the attributes a component's element
 * bears; `plain` says whether a value can be written in a class.
 */
export function sheetOf(
  declarations: readonly Declaration[],
  settings: ReadonlySet<string>,
  plain: (one: Declaration) => boolean,
): Sheet {
  const sheet: Sheet = { rules: [], kept: [] };
  let index = 0;
  while (index < declarations.length) {
    const within = declarations[index]?.within ?? [];
    const held: Declaration[] = [];
    // One block's declarations share the very list they were read under.
    for (; index < declarations.length; index++) {
      const one = declarations[index];
      if (one?.within !== within) break;
      held.push(one);
    }
    if (within.some(foreign)) continue;
    const selectors = within.at(-1) ?? "";
    const media = within.length === 2 ? mediaOf(within[0] ?? "") : "";
    if (within.length > 2 || media === null || selectors.startsWith("@")) {
      sheet.kept.push({ within, declarations: held });
      continue;
    }
    const said = held.filter(plain);
    const other = held.filter((one) => !plain(one));
    if (other.length) sheet.kept.push({ within, declarations: other });
    const cost = said.reduce((sum, { value }) => sum + 8 + (value.length >> 2), 1);
    const left: string[] = [];
    const every: string[] = [];
    for (const selector of listed(selectors)) {
      if (selector === "*" || /^\*?::?(before|after)$/.test(selector)) {
        every.push(selector);
        continue;
      }
      const read = selectorOf(selector, settings);
      if (read === "shown") continue;
      if (!read || read.compounds.at(-1)?.tag === "html") left.push(selector);
      else
        sheet.rules.push({
          compounds: read.compounds,
          weight: read.weight,
          variant: [media, ...read.variants]
            .filter(Boolean)
            .map((one) => `${one}:`)
            .join(""),
          declarations: said,
          cost,
        });
    }
    const more = every.length
      ? said.filter((one) => !RESET.has(`${one.property} ${one.value}`))
      : [];
    if (more.length)
      sheet.kept.push({
        within: [...within.slice(0, -1), every.join(", ")],
        declarations: more,
      });
    if (left.length && said.length)
      sheet.kept.push({ within: [...within.slice(0, -1), left.join(", ")], declarations: said });
  }
  return sheet;
}

const holds = (one: Compound, element: Styled) =>
  (one.tag === null || one.tag === element.tag) &&
  one.ids.every((id) => id === element.id) &&
  one.classes.every((name) => element.classes.has(name)) &&
  one.attributes.every(({ name, value }) =>
    value === null ? element.attributes.has(name) : element.attributes.get(name) === value,
  );

/** What finds the rules of an element, the weakest first. */
export function matcherOf(rules: readonly Rule[], spend: Spend): (element: Styled) => Rule[] {
  const byKey = new Map<string, { rule: Rule; order: number }[]>();
  for (const [order, rule] of rules.entries()) {
    const own = rule.compounds.at(-1);
    const key = own?.classes[0] ? `.${own.classes[0]}` : (own?.tag ?? "*");
    const held = byKey.get(key);
    if (held) held.push({ rule, order });
    else byKey.set(key, [{ rule, order }]);
  }
  const matches = ({ compounds, variant, cost }: Rule, element: Styled): boolean => {
    spend();
    if (variant.includes("data-[") && !element.bears) return false;
    // Told from the last compound back; a descendant's place is tried at each ancestor.
    const from = (index: number, at: Styled | null): boolean => {
      const one = compounds[index];
      if (!one) return true;
      for (let candidate = at; candidate; candidate = candidate.parent) {
        spend();
        if (holds(one, candidate)) {
          if (index === 0) return true;
          if (from(index - 1, candidate.parent)) return true;
        }
        if (compounds[index + 1]?.child || index === compounds.length - 1) return false;
      }
      return false;
    };
    const reached = from(compounds.length - 1, element);
    if (reached) spend(cost);
    return reached;
  };
  return (element) =>
    [...[...element.classes].map((name) => `.${name}`), element.tag, "*"]
      .flatMap((key) => byKey.get(key) ?? [])
      .filter(({ rule }) => matches(rule, element))
      .sort((a, b) => a.rule.weight - b.rule.weight || a.order - b.order)
      .map(({ rule }) => rule);
}

/** What stays CSS, written again. */
export function writtenCss(kept: Sheet["kept"], rename: (value: string) => string): string {
  return kept
    .map(({ within, declarations }) => {
      const body = declarations.map(({ property, value }) => `  ${property}: ${rename(value)};`);
      return `${within.join(" { ")} {\n${body.join("\n")}\n${"}".repeat(within.length)}`;
    })
    .join("\n");
}
