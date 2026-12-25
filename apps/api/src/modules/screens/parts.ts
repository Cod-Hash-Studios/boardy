import {
  type ComponentFaultDTO,
  type ComponentSpecDTO,
  componentSpecSchema,
} from "@app/types/modules/design/dto";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { clipped } from "../../common/clipped";
import { attributeOf, marksOf, type Tag, tagsOf } from "./markup";

/**
 * What a page is made of: the parts it includes, and those it uses as components, each a tag with
 * settings replaced by its file (`docs/decisions/0035`). No script reaches the page for it: what is
 * served, drawn and exported is the HTML written here.
 */

/** `<boardy-part src="parts/nav.html"></boardy-part>`, or self-closed. */
const PART_TAGS = attributeOf({
  tag: /<boardy-part\b/gi,
  head: /\bsrc\s*=\s*["']/gi,
  value: /parts\/[^"']/iy,
  paired: true,
  whole: true,
});

interface Include {
  kind: "include";
  from: number;
  to: number;
  path: string;
}

/** Each include of a page, with the closing tag that follows it at once. */
function* includesOf(html: string): Iterable<Include> {
  const closing = /\s*<\/boardy-part\s*>/iy;
  for (const { start, from, to, end } of PART_TAGS(html)) {
    closing.lastIndex = end;
    const closed = html[end - 2] !== "/" && closing.test(html);
    yield {
      kind: "include",
      from: start,
      to: closed ? closing.lastIndex : end,
      path: html.slice(from, to),
    };
  }
}

/** A component's tag: `cb-bouton` is `parts/bouton.html`. */
const COMPONENT = /^cb-([a-z0-9][a-z0-9_-]{0,60})$/;
/** Most files use none, and are never read tag by tag. */
const USES = /<cb-[a-z0-9]/i;

const pathOf = ({ name }: Tag): string | null => {
  const called = COMPONENT.exec(name)?.[1];
  return called ? `parts/${called}.html` : null;
};

/** The parts a file uses as components, in order, each use counted. */
function* componentsOf(html: string): Iterable<{ from: number; path: string }> {
  if (!USES.test(html)) return;
  for (const tag of tagsOf(html)) {
    const path = pathOf(tag);
    if (path) yield { from: tag.at, path };
  }
}

/** The parts a file uses as components, once each. */
export const componentsIn = (html: string): string[] => [
  ...new Set([...componentsOf(html)].map(({ path }) => path)),
];

/** Every part a screen names, each time it does, in order. */
const namesIn = (html: string): string[] =>
  [...includesOf(html), ...componentsOf(html)]
    .sort((a, b) => a.from - b.from)
    .map(({ path }) => path);

/** The parts a screen includes or uses, in order, once each. */
export function partsOf(html: string): string[] {
  return [...new Set(namesIn(html))];
}

/** The parts one screen shows, each time counted, and its page with them, in bytes: what serving it builds. */
export const PAGE_BOUNDS = { includes: 1000, bytes: 8_000_000 };

/** What a page still has room for. */
function roomOf(html: string) {
  let bytes = Buffer.byteLength(html);
  let parts = 0;
  let past = false;
  return {
    /** Whether one more part fits; past one that does not, none does. */
    take(size: number): boolean {
      past ||= parts === PAGE_BOUNDS.includes || bytes + size > PAGE_BOUNDS.bytes;
      if (past) return false;
      bytes += size;
      parts += 1;
      return true;
    },
    now: () => ({ fitting: parts, past, bytes }),
  };
}

/**
 * How many of the parts a page names fit its bounds (`PAGE_BOUNDS`), counted before anything is
 * built: a part of 500 KB included by a tag of 40 bytes, thousands of times, is a page no process
 * holds. `sizeOf` answers a part's bytes, 0 for one the board lacks. What a component's own file
 * uses is not counted here.
 */
export function includesWithin(
  html: string,
  sizeOf: (path: string) => number,
): { fitting: number; past: boolean; bytes: number } {
  const room = roomOf(html);
  for (const path of namesIn(html)) if (!room.take(sizeOf(path))) break;
  return room.now();
}

/**
 * The parts to read for a page naming `paths`, in its order: up to the first that passes the page's
 * weight, that one included so `resolveParts()` stops at it and says so. Each part may have grown
 * since the page was let in: a thousand of them, read whole, is 500 MB.
 */
function partsToRead<Part extends { path: string; sizeBytes: number }>(
  rows: readonly Part[],
  paths: readonly string[],
): Part[] {
  const held = new Map(rows.map((row) => [row.path, row]));
  const read: Part[] = [];
  let bytes = 0;
  for (const path of paths) {
    const row = held.get(path);
    if (!row) continue;
    read.push(row);
    bytes += row.sizeBytes;
    if (bytes > PAGE_BOUNDS.bytes) break;
  }
  return read;
}

/** The text of each part a file shows: those it names, then those their files use, level by level. */
export async function readParts<Part extends { path: string; sizeBytes: number }>(
  html: string,
  find: (paths: string[]) => Promise<readonly Part[]>,
  read: (part: Part) => Promise<string>,
): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  let wanted = partsOf(html);
  let bytes = 0;
  for (let level = 0; level < DESIGN_LIMITS.componentLevels && wanted.length > 0; level++) {
    const inside = new Set<string>();
    for (const part of partsToRead(await find(wanted), wanted)) {
      const text = await read(part);
      texts.set(part.path, text);
      bytes += part.sizeBytes;
      for (const path of componentsIn(text)) inside.add(path);
    }
    if (bytes > PAGE_BOUNDS.bytes) break;
    // Past as many, the page is cut before it shows them.
    wanted = [...inside].filter((path) => !texts.has(path)).slice(0, PAGE_BOUNDS.includes);
  }
  return texts;
}

/** A stretch of a file, and what is not written as it stands there, in order. */
interface Piece {
  from: number;
  to: number;
  holes: Hole[];
}

interface Use {
  kind: "use";
  from: number;
  to: number;
  path: string;
  tag: Tag;
  /** What it is given, `null` when it holds nothing. */
  inner: Piece | null;
  /** Its own children bound for a named slot. */
  slotted: { name: string; from: number; to: number }[];
  /** The one element of a component's file, which bears what that one is given. */
  root: boolean;
}

interface Slot {
  kind: "slot";
  from: number;
  to: number;
  name: string;
  /** What it shows when nothing is given for it. */
  inner: Piece | null;
}

type Hole =
  | Include
  | Use
  | Slot
  /** The opening tag of a component's one element. */
  | { kind: "root"; from: number; to: number; tag: Tag }
  /** The settings, and the styles, which the page writes once. */
  | { kind: "gone"; from: number; to: number };

/** A file read for what the page puts in its place. */
interface Read {
  text: string;
  whole: Piece;
  /** Of a component: what it declares (`null` when it declares nothing), its styles, its elements. */
  spec: ComponentSpecDTO | null;
  unreadable: boolean;
  styles: string;
  roots: number;
  slots: Set<string>;
  /** Its unnamed slot shows nothing of its own. */
  bare: boolean;
}

/** As deep as slots and components are nested in one file; past it they are left as written. */
const DEEPEST = 64;

const endOf = (tag: Tag) => tag.closing?.end ?? tag.end;
const attribute = (tag: Tag, name: string) =>
  tag.attributes.find((one) => one.name === name)?.value;

/** What a part is called as a component, `null` for one no tag can name. */
export const componentNamed = (path: string): string | null => {
  const name = path.slice("parts/".length, -".html".length);
  return COMPONENT.test(`cb-${name}`) ? name : null;
};

/** What a part declares and shows as a component. */
export function describedPart(html: string): {
  spec: ComponentSpecDTO | null;
  slots: string[];
  bare: boolean;
} {
  const { spec, slots, bare } = readAs(html, "component");
  return { spec, slots: [...slots], bare };
}

/** Whether a part begins with its settings. */
export const isComponent = (html: string) => /^\s*<script\b[^>]*\sdata-cb-component\b/i.test(html);

/** One that says only where a repository holds it is a part as any other: shown as it is written. */
const isBare = (spec: ComponentSpecDTO | null) =>
  spec?.code !== undefined && spec.states.length === 0 && Object.keys(spec.settings).length === 0;

function specOf(text: string): ComponentSpecDTO | null {
  try {
    return componentSpecSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Beside a component's element, never it. */
const ASIDE = new Set(["style", "script", "link", "meta"]);

/**
 * A file's holes, found in one pass over its tags: `screen` includes parts and uses components, a
 * `part` uses them, a `component` has slots too, and one element that bears its settings.
 */
function readAs(text: string, as: "screen" | "part" | "component"): Read {
  // The blanks around a component's element would part it from what it stands beside.
  const blank = /\s*/y;
  const pastBlanks = (at: number) => {
    blank.lastIndex = at;
    return at + (blank.exec(text)?.[0].length ?? 0);
  };
  const whole =
    as === "component"
      ? { from: pastBlanks(0), to: Math.max(pastBlanks(0), text.trimEnd().length), holes: [] }
      : { from: 0, to: text.length, holes: [] };
  const file: Read = {
    text,
    whole,
    spec: null,
    unreadable: false,
    styles: "",
    roots: 0,
    slots: new Set(),
    bare: false,
  };
  const open: { piece: Piece; use?: Use /** Where its next child may start. */; next: number }[] = [
    { piece: file.whole, next: 0 },
  ];
  const add = (hole: Hole, inner?: Piece | null) => {
    const holes = open.at(-1)?.piece.holes ?? file.whole.holes;
    // One that starts inside another is that one's own text (an address, an attribute).
    if (hole.from < (holes.at(-1)?.to ?? open.at(-1)?.piece.from ?? 0)) return;
    holes.push(hole);
    if (inner && open.length < DEEPEST)
      open.push({
        piece: inner,
        next: inner.from,
        ...(hole.kind === "use" ? { use: hole } : {}),
      });
  };
  const leave = (at: number) => {
    while (open.length > 1 && (open.at(-1)?.piece.to ?? 0) <= at) open.pop();
  };
  const includes = as === "screen" ? [...includesOf(text)] : [];
  let next = 0;
  const includesTo = (at: number) => {
    for (let one = includes[next]; one && one.from < at; one = includes[++next]) {
      leave(one.from);
      add(one);
    }
  };
  const tags = as === "component" || USES.test(text) ? tagsOf(text) : [];
  for (const [index, tag] of tags.entries()) {
    includesTo(tag.at);
    leave(tag.at);
    const holder = open.at(-1);
    const own = holder !== undefined && tag.at >= holder.next;
    if (own) holder.next = endOf(tag);
    const inner = tag.closing && { from: tag.end, to: tag.closing.at, holes: [] };
    const path = pathOf(tag);
    let root = false;
    if (own && holder.use) {
      const name = attribute(tag, "slot")?.trim();
      if (name) holder.use.slotted.push({ name, from: tag.at, to: endOf(tag) });
    } else if (own && as === "component" && open.length === 1) {
      if (index === 0 && isComponent(text)) {
        file.spec = specOf(text.slice(tag.end, tag.closing?.at));
        file.unreadable = file.spec === null;
        add({ kind: "gone", from: tag.at, to: pastBlanks(endOf(tag)) });
      } else if (tag.name === "style") {
        file.styles += text.slice(tag.at, endOf(tag));
        add({ kind: "gone", from: tag.at, to: pastBlanks(endOf(tag)) });
      } else if (!ASIDE.has(tag.name)) {
        root = file.roots === 0;
        file.roots += 1;
        if (root && !path && tag.name !== "slot")
          add({ kind: "root", from: tag.at, to: tag.end, tag });
      }
    }
    if (path) {
      const { at: from } = tag;
      add({ kind: "use", from, to: endOf(tag), path, tag, inner, slotted: [], root }, inner);
    } else if (as === "component" && tag.name === "slot") {
      const name = attribute(tag, "name")?.trim() ?? "";
      file.slots.add(name);
      if (name === "" && !(inner && text.slice(inner.from, inner.to).trim())) file.bare = true;
      add({ kind: "slot", from: tag.at, to: endOf(tag), name, inner }, inner);
    }
  }
  includesTo(text.length);
  return file;
}

/** What a use is given, by the slot it is for: the unnamed one's is what no child names a slot for. */
function fillsOf(use: Use, text: string): Map<string, Piece[]> {
  const fills = new Map<string, Piece[]>();
  if (!use.inner) return fills;
  const { from, to, holes } = use.inner;
  let next = 0;
  const cut = (name: string, start: number, end: number) => {
    const held: Hole[] = [];
    for (let hole = holes[next]; hole && hole.from < end; hole = holes[++next]) held.push(hole);
    if (start === end) return;
    const pieces = fills.get(name) ?? [];
    pieces.push({ from: start, to: end, holes: held });
    fills.set(name, pieces);
  };
  let at = from;
  for (const one of use.slotted) {
    cut("", at, one.from);
    cut(one.name, one.from, one.to);
    at = one.to;
  }
  cut("", at, to);
  if (fills.get("")?.every((piece) => text.slice(piece.from, piece.to).trim() === ""))
    fills.delete("");
  return fills;
}

interface Given {
  name: string;
  value: string;
}

/** What a use says of its place in the page rather than of its look: written on its element as it is. */
const PLACED =
  /^(class|style|id|title|hidden|lang|dir|role|tabindex|href|target|on[a-z]+|(data|aria)-.+)$/;

/** Attributes written over others: a class and a style are added to those there. */
function over(own: readonly Given[], given: readonly Given[]): Given[] {
  return given.map(({ name, value }) => {
    if (name !== "class" && name !== "style") return { name, value };
    const held = own.find((one) => one.name === name)?.value.trim();
    if (!held) return { name, value };
    return { name, value: `${held}${name === "class" || held.endsWith(";") ? " " : "; "}${value}` };
  });
}

/** An opening tag with attributes written on it, the others as they were. */
function opening(text: string, tag: Tag, given: readonly Given[]): string {
  if (given.length === 0) return text.slice(tag.at, tag.end);
  const names = new Set(given.map((one) => one.name));
  let at = tag.at + 1 + tag.name.length;
  let written = text.slice(tag.at, at);
  for (const { name, value } of over(tag.attributes, given))
    written += ` ${name}="${value.replaceAll('"', "&quot;")}"`;
  for (const { name, start, end } of tag.attributes) {
    if (!names.has(name)) continue;
    written += text.slice(at, start);
    at = end;
  }
  return written + text.slice(at, tag.end);
}

/** A file being written in the page, and whose it is. */
interface Frame {
  file: Read;
  level: number;
  /** The components it stands in, its own the last. */
  within: readonly string[];
  /** What its element bears. */
  given: readonly Given[];
  /** What its slots show, each once, written in the file that uses it. */
  fills: Map<string, Piece[]>;
  user: Frame | null;
}

/** Said in the page itself, where its first include past the bounds would have been. */
const PAST_INCLUDES = `<p style="all:revert;margin:16px;font:16px sans-serif;color:#b00020;background:#fff">Boardy: the parts from here on are left out. A screen includes at most ${PAGE_BOUNDS.includes} parts and ${PAGE_BOUNDS.bytes / 1_000_000} MB with them.</p>`;

/**
 * A file with its parts in their place. A part it includes is written as it is, one level deep, but
 * for the components it uses. A component is its file with its settings on its element and what it is
 * given in its slots; its styles are written once, before the page's own. One the board lacks, that
 * stands in itself, or lies deeper than four files, is an empty element naming it.
 */
function build(html: string, parts: ReadonlyMap<string, string>, path: string | null) {
  const out: string[] = [];
  const styles = new Map<string, string>();
  const files = new Map<string, Read>();
  const sizes = new Map<string, number>();
  const faults = new Map<string, ComponentFaultDTO>();
  const room = roomOf(html);
  let told = false;

  const fits = (part: string) => {
    const size = sizes.get(part) ?? Buffer.byteLength(parts.get(part) ?? "");
    sizes.set(part, size);
    return room.take(size);
  };
  const pastBounds = (tag: string, part: string) => {
    out.push(`<${tag} data-past="${part}">${told ? "" : PAST_INCLUDES}</${tag}>`);
    told = true;
  };
  const fileOf = (part: string, text: string, as: "part" | "component") => {
    const key = `${as} ${part}`;
    const file = files.get(key) ?? readAs(text, as);
    files.set(key, file);
    return file;
  };
  const say = (component: string, { fault, ...said }: Omit<ComponentFaultDTO, "component">) => {
    if (faults.size === DESIGN_LIMITS.faults) return;
    const told: ComponentFaultDTO = { component, fault };
    if (said.name !== undefined) told.name = clipped(said.name);
    if (said.value !== undefined) told.value = clipped(said.value);
    if (said.takes)
      told.takes = said.takes.slice(0, DESIGN_LIMITS.settingValues).map((one) => clipped(one));
    faults.set(JSON.stringify(told), told);
  };

  const onces = new Set<string>();
  /** A value its component lets a screen show once, shown again whichever file asks for it. */
  const count = (part: string, { spec }: Read, given: readonly Given[]) => {
    for (const [name, { once }] of Object.entries(spec?.settings ?? {})) {
      const value = given.find((one) => one.name === `data-${name}`)?.value;
      if (value === undefined || !once.includes(value)) continue;
      const shown = `${part} ${name} ${value}`;
      if (onces.has(shown)) say(part, { fault: "repeated", name, value });
      onces.add(shown);
    }
  };

  const write = ({ from, to, holes }: Piece, frame: Frame) => {
    const { text } = frame.file;
    let at = from;
    for (const hole of holes) {
      out.push(text.slice(at, hole.from));
      at = hole.to;
      if (hole.kind === "include") include(hole.path, frame);
      else if (hole.kind === "use") use(hole, frame);
      else if (hole.kind === "slot") slot(hole, frame);
      else if (hole.kind === "root") out.push(opening(text, hole.tag, frame.given));
    }
    out.push(text.slice(at, to));
  };

  const include = (part: string, frame: Frame) => {
    if (!fits(part)) return pastBounds("boardy-part", part);
    const text = parts.get(part);
    if (text === undefined) {
      out.push(`<boardy-part data-missing="${part}"></boardy-part>`);
      return;
    }
    out.push(`<boardy-part src="${part}">`);
    const inside = { level: 1, within: [part], fills: new Map(), user: frame };
    const file = isComponent(text) ? fileOf(part, text, "component") : null;
    if (file && !isBare(file.spec)) {
      styles.set(part, file.styles);
      const given = settled(part, file, [], null);
      count(part, file, given);
      write(file.whole, { ...inside, file, given });
    } else if (USES.test(text)) {
      const file = fileOf(part, text, "part");
      write(file.whole, { ...inside, file, given: [] });
    } else out.push(text);
    out.push("</boardy-part>");
  };

  const use = (hole: Use, frame: Frame) => {
    const { path: part, tag } = hole;
    // What is asked is the file's own to correct; how files stand in each other, anyone's.
    const mine = frame.user === null;
    const kept = tag.attributes.filter((one) => one.name.startsWith("data-cb-"));
    const mark = (why: string) =>
      out.push(
        opening(`<${tag.name}>`, { ...tag, at: 0, end: tag.name.length + 2, attributes: [] }, [
          ...kept,
          { name: `data-${why}`, value: part },
        ]),
        `</${tag.name}>`,
      );
    if (!fits(part)) return pastBounds(tag.name, part);
    if (mine && !tag.closing && !tag.alone) say(part, { fault: "unclosed" });
    if (frame.within.includes(part)) {
      say(part, { fault: "inside_itself" });
      return mark("refused");
    }
    if (frame.level === DESIGN_LIMITS.componentLevels) {
      say(part, { fault: "too_deep" });
      return mark("refused");
    }
    const text = parts.get(part);
    if (text === undefined) {
      if (mine) say(part, { fault: "missing" });
      return mark("missing");
    }
    const file = fileOf(part, text, "component");
    const fills = fillsOf(hole, frame.file.text);
    if (mine) {
      const takes = [...file.slots].filter(Boolean);
      for (const name of fills.keys())
        if (!file.slots.has(name))
          say(part, name === "" ? { fault: "no_slot" } : { fault: "unknown_slot", name, takes });
    }
    const own = settled(part, file, tag.attributes, mine ? say : null);
    // A component whose element is another component hands it what it was given itself.
    const handed = new Set(hole.root ? frame.given.map(({ name }) => name) : []);
    const given = hole.root
      ? [...own.filter(({ name }) => !handed.has(name)), ...over(own, frame.given)]
      : own;
    count(part, file, given);
    if (file.styles) styles.set(part, file.styles);
    write(file.whole, {
      file,
      level: frame.level + 1,
      within: [...frame.within, part],
      given,
      fills,
      user: frame,
    });
  };

  const slot = ({ name, inner }: Slot, frame: Frame) => {
    const pieces = frame.fills.get(name);
    if (pieces && frame.user) {
      frame.fills.delete(name);
      for (const piece of pieces) write(piece, frame.user);
    } else if (inner) write(inner, frame);
  };

  const file = readAs(html, path ? "component" : "screen");
  if (path) {
    if (file.unreadable) say(path, { fault: "unreadable" });
    else if (file.spec && !isBare(file.spec) && file.roots !== 1) say(path, { fault: "root" });
  }
  write(file.whole, {
    file,
    level: path ? 1 : 0,
    within: path ? [path] : [],
    given: [],
    fills: new Map(),
    user: null,
  });
  return {
    html: styled(out.join(""), [...styles.values()].join("")),
    past: room.now().past,
    faults: [...faults.values()],
  };
}

/** What a component's element bears: its settings and its state, then what places it. */
function settled(
  part: string,
  { spec }: Read,
  attributes: readonly Given[],
  say: ((component: string, fault: Omit<ComponentFaultDTO, "component">) => void) | null,
): Given[] {
  const settings = spec?.settings ?? {};
  const states = spec?.states ?? [];
  const given: Given[] = [];
  const set = new Map(
    Object.entries(settings).flatMap(([name, one]) => (one.default ? [[name, one.default]] : [])),
  );
  const named = new Set<string>();
  for (const { name, value } of attributes) {
    // Written twice on a tag, the first holds, as in a browser.
    if (named.has(name)) continue;
    named.add(name);
    const setting = Object.hasOwn(settings, name) ? settings[name] : undefined;
    if (setting?.values.includes(value)) set.set(name, value);
    else if (setting) say?.(part, { fault: "unknown_value", name, value, takes: setting.values });
    else if (name === "state") {
      if (states.includes(value)) given.push({ name: "data-state", value });
      else say?.(part, { fault: "unknown_state", value, takes: states });
    } else if (PLACED.test(name)) given.push({ name, value });
    else if (name !== "slot")
      say?.(part, { fault: "unknown_setting", name, takes: Object.keys(settings) });
  }
  return [...[...set].map(([name, value]) => ({ name: `data-${name}`, value })), ...given];
}

/** The components' styles before any of the page's own, which so keeps the last word. */
function styled(html: string, styles: string): string {
  if (!styles) return html;
  const at = stylesAt(html);
  return `${html.slice(0, at)}${styles}${html.slice(at)}`;
}

/** The page's first style, else the end of its head, else its first tag. None of its tags is kept. */
function stylesAt(html: string): number {
  let first: number | undefined;
  let inHead = false;
  for (const mark of marksOf(html)) {
    if ("closes" in mark) {
      if (inHead && mark.closes === "head") return mark.at;
      continue;
    }
    first ??= mark.at;
    if (mark.name === "head") inHead = true;
    const styles =
      mark.name === "style" ||
      (mark.name === "link" && attribute(mark, "rel")?.toLowerCase().includes("stylesheet"));
    if (styles || mark.name === "body") return mark.at;
  }
  return first ?? 0;
}

/** Whether a page passes its bounds once its components' own files are counted. */
export const passesBounds = (html: string, parts: ReadonlyMap<string, string>): boolean =>
  build(html, parts, null).past;

/** A screen with its parts in their place (`build`). */
export const resolveParts = (html: string, parts: ReadonlyMap<string, string>): string =>
  build(html, parts, null).html;

/** What a file, at `path`, asks of the components it uses that their parts do not hold. */
export const faultsOf = (
  path: string,
  html: string,
  parts: ReadonlyMap<string, string>,
): ComponentFaultDTO[] =>
  USES.test(html) || isComponent(html)
    ? build(html, parts, path.startsWith("parts/") ? path : null).faults
    : [];
