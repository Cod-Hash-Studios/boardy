import type { NewElement } from "@app/types/modules/screens/inputs";
import { AppError } from "../../common/errors";
import { elementsOf, sizesOf } from "./elements";

/**
 * BRD-56: what a person does to an element from the board's layers, kept in the screen's file: the
 * name they gave it, that it is taken out of the page, that it is locked. A move lifts an element's
 * own bytes and lays them elsewhere: what it leaves and what it passes stay byte for byte.
 */

export const NAME_ATTRIBUTE = "data-cb-name";
/** On an element taken out of the page; its value is the inline `display` it had, put back with it. */
export const HIDDEN_ATTRIBUTE = "data-cb-hidden";
export const LOCKED_ATTRIBUTE = "data-cb-locked";

export const LAYER_ATTRIBUTES = [NAME_ATTRIBUTE, HIDDEN_ATTRIBUTE, LOCKED_ATTRIBUTE] as const;

/** A letter an attribute writes by its name or its number: `&quot;`, as a string in a style is. */
const REFERENCE = /&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,30});/iy;
const QUOTES: ReadonlyMap<string, string> = new Map([
  ["&quot;", '"'],
  ["&#34;", '"'],
  ["&#x22;", '"'],
  ["&apos;", "'"],
  ["&#39;", "'"],
  ["&#x27;", "'"],
]);

/**
 * An inline style's declarations as written; a semicolon in a string, an address, a comment or a
 * reference ends none. Read once from end to end: a file may write one of its whole size, and leave
 * anything open.
 */
function declarationsOf(style: string | null): string[] {
  const text = style ?? "";
  const found: string[] = [];
  let from = 0;
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    let letter = text[i] ?? "";
    if (letter === "&") {
      REFERENCE.lastIndex = i;
      const [reference] = REFERENCE.exec(text) ?? [];
      if (reference) {
        i += reference.length - 1;
        letter = QUOTES.get(reference.toLowerCase()) ?? "";
      }
    }
    if (letter === "\\") i++;
    else if (quote) quote = letter === quote ? "" : quote;
    else if (letter === '"' || letter === "'") quote = letter;
    else if (letter === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (letter === "(") depth++;
    else if (letter === ")") depth = Math.max(0, depth - 1);
    else if (letter === ";" && depth === 0) {
      found.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return [...found, text.slice(from)].map((one) => one.trim()).filter((one) => one !== "");
}

const propertyOf = (declaration: string) =>
  declaration
    .slice(0, Math.max(0, declaration.indexOf(":")))
    .trim()
    .toLowerCase();

/** An inline style with `values` set last, `null` taking one out; the others kept in their order. */
export function withStyle(
  style: string | null,
  values: Readonly<Record<string, string | null>>,
): string {
  const kept = declarationsOf(style).filter((one) => !(propertyOf(one) in values));
  const set = Object.entries(values).flatMap(([name, value]) =>
    value === null ? [] : [`${name}:${value}`],
  );
  return [...kept, ...set].join(";");
}

export function setStyle(
  element: HTMLRewriterTypes.Element,
  values: Readonly<Record<string, string | null>>,
): void {
  const style = withStyle(element.getAttribute("style"), values);
  if (style) element.setAttribute("style", style);
  else element.removeAttribute("style");
}

/** Its look set by hand; a hidden element stays out, the `display` given it kept for its return. */
export function setLook(
  element: HTMLRewriterTypes.Element,
  { display, ...values }: Readonly<Record<string, string | null>>,
): void {
  if (display !== undefined && element.hasAttribute(HIDDEN_ATTRIBUTE)) {
    element.setAttribute(HIDDEN_ATTRIBUTE, display ?? "");
    setStyle(element, values);
  } else setStyle(element, display === undefined ? values : { ...values, display });
}

/** Taken out of the page by its inline `display`, which holds in an export as on the board. */
export function setHidden(element: HTMLRewriterTypes.Element, hidden: boolean): void {
  const was = element.getAttribute(HIDDEN_ATTRIBUTE);
  if (hidden === (was !== null)) return;
  if (hidden) {
    const inline = declarationsOf(element.getAttribute("style"))
      .filter((one) => propertyOf(one) === "display")
      .at(-1);
    element.setAttribute(HIDDEN_ATTRIBUTE, inline?.slice(inline.indexOf(":") + 1).trim() ?? "");
    setStyle(element, { display: "none" });
  } else {
    element.removeAttribute(HIDDEN_ATTRIBUTE);
    setStyle(element, { display: was || null });
  }
}

const astray = (at: number) =>
  new AppError(`Element ${at} cannot be moved there`, "VALIDATION_ERROR");

type Where = "before" | "after" | "inside";

/** Three marks no file holds: around an element, and where something goes. */
const marks = () =>
  [0, 1, 2].map(() => `<!--${crypto.randomUUID()}-->`) as [string, string, string];

/** The file with the element `around` names between its marks, and `target`'s beside another or in its end. */
function marked(
  html: string,
  around: { at: number; start: string; end: string } | null,
  target: { to: number; where: Where; here: string } | null,
): string {
  let place = 0;
  return new HTMLRewriter()
    .on("*", {
      element(element) {
        const mine = place++;
        if (around?.at === mine)
          element.before(around.start, { html: true }).after(around.end, { html: true });
        if (target?.to !== mine) return;
        const { where, here } = target;
        if (where === "before") element.before(here, { html: true });
        else if (where === "after") element.after(here, { html: true });
        else if (element.canHaveContent && !element.selfClosing)
          element.append(here, { html: true });
      },
    })
    .transform(html);
}

/** The file with the element at `at`, and all it holds, moved beside the one at `to`, or into its end. */
export function moved(
  html: string,
  { at, to, where }: { at: number; to: number; where: Where },
): string {
  const size = sizesOf(elementsOf(html))[at] ?? 1;
  if (to >= at && to < at + size) throw astray(at);
  const [start, end, here] = marks();
  const file = marked(html, { at, start, end }, { to, where, here });
  const [from, until] = [file.indexOf(start), file.indexOf(end)];
  const piece = file.slice(from + start.length, until);
  const rest = file.slice(0, from) + file.slice(until + end.length);
  const target = rest.indexOf(here);
  if (target === -1) throw astray(at);
  return rest.slice(0, target) + piece + rest.slice(target + here.length);
}

/** The file with a twin of the element at `at` after it; an id it bears stays the first's (`keepIds`). */
export function duplicated(html: string, at: number): string {
  const [start, end] = marks();
  const file = marked(html, { at, start, end }, null);
  const [from, until] = [file.indexOf(start), file.indexOf(end)];
  const piece = file.slice(from + start.length, until);
  const past = from + piece.length;
  return html.slice(0, past) + piece + html.slice(past);
}

/** What a person adds, as a screen writes it: its look is the screen's own, but a block's, seen empty. */
function written(element: NewElement): string {
  switch (element.what) {
    case "title":
      return `<h2>${Bun.escapeHTML(element.words)}</h2>`;
    case "text":
      return `<p>${Bun.escapeHTML(element.words)}</p>`;
    case "button":
      return `<button type="button">${Bun.escapeHTML(element.words)}</button>`;
    case "block":
      return '<div style="display:flex;flex-direction:column;gap:16px;padding:24px"></div>';
    case "image":
      return `<img src="${element.src}" alt="" style="width:100%">`;
    case "part":
      return `<boardy-part src="${element.src}"></boardy-part>`;
  }
}

/** The file with a new element beside the one at `at`, or into its end. */
export function added(
  html: string,
  { at, where, element }: { at: number; where: Where; element: NewElement },
): string {
  const [, , here] = marks();
  const file = marked(html, null, { to: at, where, here });
  const target = file.indexOf(here);
  if (target === -1) throw new AppError(`Nothing goes in element ${at}`, "VALIDATION_ERROR");
  return file.slice(0, target) + written(element) + file.slice(target + here.length);
}
