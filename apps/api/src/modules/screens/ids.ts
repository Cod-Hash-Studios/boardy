import { elementsOf, type FileElement, type FileElements } from "./elements";
import { LAYER_ATTRIBUTES } from "./layers";

/**
 * An element named for good by an id written in its file (`docs/decisions/0033`): given once
 * something refers to it, kept from one write to the next, lost rather than moved to a guess.
 */

export const ID_ATTRIBUTE = "data-cb-id";

/**
 * What a row keeps of its file's ids: those it holds, and the SHA-256s of the versions that differ
 * from it by their ids alone, one version with it to a write that names them. Of another file than
 * the row's (a restore, a release that knows nothing of it), it says nothing of the row's.
 */
export interface FileIds {
  sha256: string;
  /** `null` past `MOST_IDS`. */
  ids: string[] | null;
  same: string[];
}

/** Every read of a board brings its screens' rows: what each keeps is bounded. */
const MOST_IDS = 500;
const MOST_SAME = 64;

export const fileIdsOf = (sha256: string, ids: string[], same: readonly string[]): FileIds => ({
  sha256,
  ids: ids.length > MOST_IDS ? null : ids,
  same: same.slice(-MOST_SAME),
});

interface Filed {
  fileSha256: string;
  fileIds: FileIds | null;
}

/** The ids of a row's file; `null` when the file alone would say. */
export const heldIds = ({ fileSha256, fileIds }: Filed): string[] | null =>
  fileIds?.sha256 === fileSha256 ? fileIds.ids : null;

/** The versions a row's file differs from by its ids alone. */
export const sameVersions = ({ fileSha256, fileIds }: Filed): string[] =>
  fileIds?.sha256 === fileSha256 ? fileIds.same : [];

/** Every SHA-256 that names the version a row holds, its ids apart. */
export const versionsOf = (row: Filed): string[] => [row.fileSha256, ...sameVersions(row)];

/** Whether a SHA-256 names the version a row holds, its ids apart. */
export const namesVersion = (row: Filed, sha256: string): boolean =>
  versionsOf(row).includes(sha256);

const ID = /^[a-z0-9]{6}$/;
const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * The document and what a page reads rather than shows: nothing a person points at. Neither named nor
 * marked, which would alter what a style or a script reads.
 */
export const UNSHOWN: ReadonlySet<string> = new Set([
  "html",
  "head",
  "body",
  "title",
  "meta",
  "link",
  "style",
  "script",
  "base",
  "noscript",
  "template",
]);

function newId(taken: ReadonlySet<string>): string {
  for (;;) {
    // 252 is the last multiple of 36 a byte reaches: past it some letters would come more often.
    const id = [...crypto.getRandomValues(new Uint8Array(24))]
      .filter((byte) => byte < 252)
      .slice(0, 6)
      .map((byte) => LETTERS[byte % 36])
      .join("");
    if (ID.test(id) && !taken.has(id)) return id;
  }
}

/** The place each id names: the first of the file to bear it, an id of another form naming none. */
function placesOf({ elements }: FileElements): Map<string, number> {
  const places = new Map<string, number>();
  for (const { at, attributes } of elements) {
    const id = attributes.get(ID_ATTRIBUTE);
    if (id !== undefined && ID.test(id) && !places.has(id)) places.set(id, at);
  }
  return places;
}

/** The ids a file holds. */
export function idsOf(html: string): string[] {
  return html.includes(ID_ATTRIBUTE) ? [...placesOf(elementsOf(html)).keys()] : [];
}

/** The file with the ids of `ids`, by place, and no other: a tag that keeps its own is not touched. */
function written(html: string, ids: ReadonlyMap<number, string>): string {
  let place = 0;
  return new HTMLRewriter()
    .on("*", {
      element(element) {
        const id = ids.get(place++) ?? null;
        if (element.getAttribute(ID_ATTRIBUTE) === id) return;
        if (id === null) element.removeAttribute(ID_ATTRIBUTE);
        else element.setAttribute(ID_ATTRIBUTE, id);
      },
    })
    .transform(html);
}

/** What Boardy writes in a file for itself. */
const OURS = [ID_ATTRIBUTE, ...LAYER_ATTRIBUTES];

/** The file as it leaves Boardy: its ids and its layers' marks taken out. */
export function withoutIds(html: string): string {
  const held = OURS.filter((name) => html.includes(name));
  if (held.length === 0) return html;
  return new HTMLRewriter()
    .on("*", {
      element(element) {
        for (const name of held) if (element.hasAttribute(name)) element.removeAttribute(name);
      },
    })
    .transform(html);
}

/** The file once its element at `at` bears an id, its own or a new one; `null` where none can. */
export function withIdAt(html: string, at: number): { html: string; id: string } | null {
  const given = withIdsAt(html, [at]);
  const id = given?.ids.get(at);
  return given && id ? { html: given.html, id } : null;
}

/** The same for several elements, each id by its place; `null` where one of them can bear none. */
export function withIdsAt(
  html: string,
  ats: Iterable<number>,
): { html: string; ids: ReadonlyMap<number, string> } | null {
  const file = elementsOf(html);
  const places = placesOf(file);
  const ids = byPlace(places);
  const held = ids.size;
  for (const at of ats) {
    const element = file.elements[at];
    if (!element || UNSHOWN.has(element.tag)) return null;
    if (ids.has(at)) continue;
    const id = newId(new Set(places.keys()));
    places.set(id, at);
    ids.set(at, id);
  }
  return { html: ids.size === held ? html : written(html, ids), ids };
}

const byPlace = (places: ReadonlyMap<string, number>) =>
  new Map([...places].map(([id, at]) => [at, id]));

const length = ({ from, to }: FileElement) => to - from;

const PRIME = 2n ** 61n - 1n;
const BASE = BigInt(Math.floor(Math.random() * 2 ** 48)) + 2n ** 48n;

/**
 * What an element says, as a number that two which say the same share. Taken from sums over the
 * file, so an element's costs the same however much it says: read whole for each, a long list or a
 * deep page would be read as many times as it holds elements.
 */
function sayingOf({ runs }: FileElements): (element: FileElement) => string {
  const sums = [0n];
  const powers = [1n];
  for (const [at, { words }] of runs.entries()) {
    sums.push(((sums[at] ?? 0n) * BASE + BigInt(Bun.hash(words))) % PRIME);
    powers.push(((powers[at] ?? 0n) * BASE) % PRIME);
  }
  return ({ from, to }) => {
    const before = ((sums[from] ?? 0n) * (powers[to - from] ?? 0n)) % PRIME;
    return `${to - from}:${((sums[to] ?? 0n) - before + PRIME) % PRIME}`;
  };
}

/**
 * What tells an element from the others: its tag, its words, its parent's tag, and the words of the
 * nearest element around it that says more, so "Choose" on two cards differs by its card. One that
 * says all the page says tells nothing apart: a change elsewhere in the page is not this element's.
 */
function keyIn(file: FileElements): (element: FileElement) => string | null {
  const saying = sayingOf(file);
  const holder = (one: FileElement) =>
    one.parent === null ? undefined : file.elements[one.parent];
  return (element) => {
    if (length(element) === 0) return null;
    const parent = holder(element);
    let around = parent;
    while (around && length(around) === length(element)) around = holder(around);
    const told = around && length(around) < file.runs.length ? saying(around) : "";
    return [element.tag, saying(element), parent?.tag ?? "", told].join(" ");
  };
}

/** The elements of a file by what tells them apart, `null` where several are alike. */
function byKey(
  { elements }: FileElements,
  keyOf: (element: FileElement) => string | null,
  sought: ReadonlySet<string>,
): Map<string, FileElement | null> {
  const found = new Map<string, FileElement | null>();
  for (const element of elements) {
    const key = keyOf(element);
    if (key !== null && sought.has(key)) found.set(key, found.has(key) ? null : element);
  }
  return found;
}

/**
 * The file `after` as it is stored over `before`: the ids it bears kept, one given twice left to the
 * first alone, and each id of `before` it dropped given back to the one element that is the same in
 * both files. An element with a twin in either is told from it by nothing: its id is lost.
 */
export function keepIds(before: string | null, after: string): { html: string; ids: string[] } {
  const held = before?.includes(ID_ATTRIBUTE) ? before : null;
  if (held === null && !after.includes(ID_ATTRIBUTE)) return { html: after, ids: [] };
  const now = elementsOf(after);
  const places = placesOf(now);
  if (held !== null) {
    const then = elementsOf(held);
    const keyThen = keyIn(then);
    const dropped = new Map<string, string>();
    for (const [id, at] of placesOf(then)) {
      const element = then.elements[at];
      const key = element && !places.has(id) ? keyThen(element) : null;
      if (key !== null) dropped.set(id, key);
    }
    if (dropped.size > 0) {
      const sought = new Set(dropped.values());
      const [were, are] = [byKey(then, keyThen, sought), byKey(now, keyIn(now), sought)];
      const taken = new Set(places.values());
      for (const [id, key] of dropped) {
        const same = were.get(key) ? are.get(key) : null;
        if (same && !taken.has(same.at)) places.set(id, same.at);
      }
    }
  }
  return { html: written(after, byPlace(places)), ids: [...places.keys()] };
}
