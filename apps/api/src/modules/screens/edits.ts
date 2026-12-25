import type { ScreenEdit, TakeBackInput } from "@app/types/modules/screens/inputs";
import { AppError } from "../../common/errors";
import { elementsOf, sizesOf } from "./elements";
import { ID_ATTRIBUTE, UNSHOWN } from "./ids";
import {
  added,
  duplicated,
  LOCKED_ATTRIBUTE,
  moved,
  NAME_ATTRIBUTE,
  setHidden,
  setLook,
  setStyle,
} from "./layers";

/**
 * BRD-50: a screen's elements changed by hand on the board. An element is named by its place among
 * the file's elements, in the order they open (`at`), marked as the screen is served and read again
 * as an edit is applied, both by the runtime's own HTML rewriter: what no edit names stays byte for
 * byte. An element a script makes as the page runs has no place in the file, and no mark.
 */

/** The attribute the served page names each element of its file by. */
export const PLACE_ATTRIBUTE = "data-cb-at";

/** Each element of the file's body marked with its place, for the page served to the board. */
export function markElements(html: string): string {
  let place = 0;
  let head = false;
  return new HTMLRewriter()
    .on("*", {
      element(element) {
        const mine = place++;
        if (element.tagName === "head") {
          head = true;
          element.onEndTag(() => {
            head = false;
          });
        }
        if (!head && !UNSHOWN.has(element.tagName))
          element.setAttribute(PLACE_ATTRIBUTE, String(mine));
      },
    })
    .transform(html);
}

/**
 * What names an element's kind as written: its tag and the names of its attributes, its id apart,
 * which a page served before it was given does not bear.
 */
function signature(element: HTMLRewriterTypes.Element): string {
  const names = [...element.attributes]
    .map(([name]) => name.toLowerCase())
    .filter((name) => name !== ID_ATTRIBUTE)
    .sort();
  return [element.tagName, ...names].join(" ");
}

/** The elements the rewriter takes with one: how many, and their kinds. */
interface Held {
  count: number;
  kinds: Set<string>;
}

/**
 * The places of the file's elements, those that hold other elements, and, for each place in
 * `holding`, the elements the rewriter takes with it; and those whose own end is written.
 */
function survey(
  html: string,
  holding: ReadonlySet<number> = new Set(),
): { count: number; parents: Set<number>; held: Map<number, Held>; closed: Set<number> } {
  let place = 0;
  const open: number[] = [];
  /** Those of `holding` among them, with their places: a nested file holds too many others open. */
  const holders: { at: number; mine: Held }[] = [];
  const parents = new Set<number>();
  const held = new Map<number, Held>();
  const closed = new Set<number>();
  new HTMLRewriter()
    .on("*", {
      element(element) {
        const mine = place++;
        const parent = open.at(-1);
        if (parent !== undefined) parents.add(parent);
        const kind = holders.length > 0 ? signature(element) : "";
        for (const holder of holders) {
          holder.mine.count++;
          holder.mine.kinds.add(kind);
        }
        const holds: Held | null = holding.has(mine) ? { count: 0, kinds: new Set() } : null;
        if (holds) held.set(mine, holds);
        if (!element.canHaveContent || element.selfClosing) {
          closed.add(mine);
          return;
        }
        open.push(mine);
        if (holds) holders.push({ at: mine, mine: holds });
        const tag = element.tagName;
        element.onEndTag((end) => {
          if (open.pop() === holders.at(-1)?.at) holders.pop();
          if (end.name.toLowerCase() === tag) closed.add(mine);
        });
      },
    })
    .transform(html);
  return { count: place, parents, held, closed };
}

/** Whether words written among an element's own bring no element it did not hold, a line break apart. */
function bringsNothing(html: string, kinds: ReadonlySet<string>): boolean {
  let foreign = false;
  new HTMLRewriter()
    .on("*", {
      element(element) {
        const kind = signature(element);
        if (kind !== "br" && !kinds.has(kind)) foreign = true;
      },
    })
    .transform(html);
  return !foreign;
}

const isLocked = (at: number) => new AppError(`Element ${at} is locked: free it first`, "CONFLICT");

/** What is done to a locked element without freeing it: none changes what it is. */
const ON_LOCKED: ReadonlySet<ScreenEdit["kind"]> = new Set(["lock", "name", "hide"]);

/** What takes all an element holds out of the file. */
const EMPTIES: ReadonlySet<ScreenEdit["kind"]> = new Set(["remove", "html"]);

/** The places whose end a change goes by: what it takes out whole, and what it lays something past. */
function endsOf(edit: ScreenEdit): number[] {
  if (EMPTIES.has(edit.kind) || edit.kind === "duplicate") return [edit.at];
  if (edit.kind === "add") return edit.where === "before" ? [] : [edit.at];
  if (edit.kind !== "move") return [];
  return edit.where === "before" ? [edit.at] : [edit.at, edit.to];
}

/**
 * Refuses to go by an end the file does not write: the rewriter ends such an element where its
 * parent does, and would take the parent's own end and all that follows, where a browser ended it
 * as the next one opened. Words set among an element's own keep that end, and only need it alone.
 */
function assertClosed(
  html: string,
  edits: readonly ScreenEdit[],
  { held, closed }: Pick<ReturnType<typeof survey>, "held" | "closed">,
): void {
  if (held.size === 0) return;
  const sizes = sizesOf(elementsOf(html));
  for (const edit of edits)
    for (const at of endsOf(edit))
      if (
        (held.get(at)?.count ?? 0) >= (sizes[at] ?? 1) ||
        !(closed.has(at) || edit.kind === "html")
      )
        throw new AppError(
          `The file never closes element ${at}: change what holds it`,
          "VALIDATION_ERROR",
        );
}

/** The element whose lock holds the one at `from`: itself, or what it is in. */
function lockOn(
  elements: ReturnType<typeof elementsOf>["elements"],
  from: number,
): number | undefined {
  for (let one = elements[from]; one; one = elements[one.parent ?? -1])
    if (one.attributes.has(LOCKED_ATTRIBUTE)) return one.at;
  return undefined;
}

/** Refuses a change of an element that a lock holds (BRD-56). */
export function assertUnlocked(html: string, at: number): void {
  if (!html.includes(LOCKED_ATTRIBUTE)) return;
  const locked = lockOn(elementsOf(html).elements, at);
  if (locked !== undefined) throw isLocked(locked);
}

/**
 * Refuses a change of what a locked element holds, itself among it, and one that would take it away
 * with what holds it (BRD-56). What goes beside it changes what holds them both, not it.
 */
function assertFree(html: string, edits: readonly ScreenEdit[]): void {
  if (!html.includes(LOCKED_ATTRIBUTE)) return;
  const { elements } = elementsOf(html);
  const holder = (at: number, where: "before" | "after" | "inside") =>
    where === "inside" ? at : (elements[at]?.parent ?? -1);
  const emptied = new Set<number | null>();
  for (const edit of edits) {
    if (ON_LOCKED.has(edit.kind)) continue;
    const locked =
      edit.kind === "add"
        ? lockOn(elements, holder(edit.at, edit.where))
        : (lockOn(elements, edit.at) ??
          (edit.kind === "move" ? lockOn(elements, holder(edit.to, edit.where)) : undefined));
    if (locked !== undefined) throw isLocked(locked);
    if (EMPTIES.has(edit.kind)) emptied.add(edit.at);
  }
  if (emptied.size === 0) return;
  // An element opens after what holds it: one pass says what leaves with those emptied.
  for (const { at, parent, attributes } of elements) {
    if (!emptied.has(parent)) continue;
    if (attributes.has(LOCKED_ATTRIBUTE)) throw isLocked(at);
    emptied.add(at);
  }
}

/** A person's words in an attribute, whose own quotes the rewriter alone escapes. */
const asWritten = (words: string) => words.replaceAll("&", "&amp;");

function apply(element: HTMLRewriterTypes.Element, edit: ScreenEdit): void {
  switch (edit.kind) {
    case "remove":
      element.remove();
      break;
    case "text":
      element.setInnerContent(edit.text, { html: false });
      break;
    case "html":
      element.setInnerContent(edit.html, { html: true });
      break;
    case "place":
      setStyle(element, {
        left: `${Math.round(edit.left)}px`,
        top: `${Math.round(edit.top)}px`,
      });
      break;
    case "name":
      if (edit.name === null) element.removeAttribute(NAME_ATTRIBUTE);
      else element.setAttribute(NAME_ATTRIBUTE, asWritten(edit.name));
      break;
    case "hide":
      setHidden(element, edit.hidden);
      break;
    case "lock":
      if (edit.locked) element.setAttribute(LOCKED_ATTRIBUTE, "");
      else element.removeAttribute(LOCKED_ATTRIBUTE);
      break;
    case "style":
      setLook(element, edit.values);
      break;
    case "image":
      if (element.tagName !== "img")
        throw new AppError(`Element ${edit.at} is no image`, "VALIDATION_ERROR");
      if (edit.src !== undefined) {
        element.setAttribute("src", edit.src);
        // Its other sizes show the image it had.
        element.removeAttribute("srcset");
      }
      if (edit.alt !== undefined) element.setAttribute("alt", asWritten(edit.alt));
      break;
  }
}

/**
 * The file with `edits` applied, each read against the file as it is: words set as text, never as
 * markup, on an element that holds no other; an element removed with what it holds; an element
 * placed by its inline `left` and `top`; what the panels do (`./layers.ts`). What moves, doubles or
 * adds an element changes the places every other edit names, so it comes alone.
 */
export function applyEdits(html: string, edits: readonly ScreenEdit[]): string {
  const { count, parents, held, closed } = survey(html, new Set(edits.flatMap(endsOf)));
  const byPlace = new Map<number, ScreenEdit[]>();
  for (const edit of edits) {
    const absent = [edit.at, edit.kind === "move" ? edit.to : 0].find((at) => at >= count);
    if (absent !== undefined)
      throw new AppError(`The screen has no element ${absent}`, "VALIDATION_ERROR");
    if (edit.kind === "text" && parents.has(edit.at))
      throw new AppError(
        `Element ${edit.at} holds other elements: its words are changed in them`,
        "VALIDATION_ERROR",
      );
    if (edit.kind === "html" && !bringsNothing(edit.html, held.get(edit.at)?.kinds ?? new Set()))
      throw new AppError(
        `The words of element ${edit.at} bring an element it did not hold`,
        "VALIDATION_ERROR",
      );
    byPlace.set(edit.at, [...(byPlace.get(edit.at) ?? []), edit]);
  }
  assertFree(html, edits);
  assertClosed(html, edits, { held, closed });
  for (const edit of edits) {
    if (edit.kind !== "move" && edit.kind !== "duplicate" && edit.kind !== "add") continue;
    if (edits.length > 1)
      throw new AppError(`A change of kind ${edit.kind} comes alone`, "VALIDATION_ERROR");
    if (edit.kind === "move") return moved(html, edit);
    return edit.kind === "add" ? added(html, edit) : duplicated(html, edit.at);
  }
  let place = 0;
  return new HTMLRewriter()
    .on("*", {
      element(element) {
        for (const edit of byPlace.get(place++) ?? []) apply(element, edit);
      },
    })
    .transform(html);
}

/** Whether a cut before `at` falls inside a character written as two units. */
const inCharacter = (text: string, at: number) =>
  /[\uD800-\uDBFF]/.test(text[at - 1] ?? "") && /[\uDC00-\uDFFF]/.test(text[at] ?? "");

/** The one stretch where two texts differ, in whole characters: Postgres refuses half of one. */
export function stretchOf(was: string, now: string): { at: number; was: string; now: string } {
  const shortest = Math.min(was.length, now.length);
  let at = 0;
  while (at < shortest && was[at] === now[at]) at++;
  if (inCharacter(was, at) || inCharacter(now, at)) at--;
  let same = 0;
  while (same < shortest - at && was.at(-1 - same) === now.at(-1 - same)) same++;
  if (inCharacter(was, was.length - same) || inCharacter(now, now.length - same)) same--;
  return { at, was: was.slice(at, was.length - same), now: now.slice(at, now.length - same) };
}

/** What takes a change back: the characters of `after` that differ, as `before` wrote them. */
export function takeBack(before: string, after: string): Omit<TakeBackInput, "sha256" | "seal"> {
  const { at, was, now } = stretchOf(before, after);
  return { start: at, end: at + now.length, text: was };
}
