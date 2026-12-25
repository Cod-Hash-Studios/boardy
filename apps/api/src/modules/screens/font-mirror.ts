import { MINUTE, SECOND } from "@app/utils/time";
import { type FontFound, fontsourceFamily, fontsourceFile } from "../../integrations/fontsource";
import { catalogueFile, catalogueFiles, FONT_FAMILIES } from "./fonts";
import { findMirroredFont, keepMirroredFont, mirroredFontBytes } from "./queries";

/**
 * Every font a screen may link by `fonts/<slug>.css`: the vendored catalogue (`./fonts.ts`), then
 * any other open family, the whole of Google Fonts among them, read from its source the first time
 * a screen names it and kept in the database, so it is asked once and served from here ever after.
 * A visitor's browser still reaches this origin alone.
 */

/** Where a family outside the catalogue is read, which a test stands in for. */
export interface FontSource {
  family: (slug: string) => Promise<FontFound>;
  file: (slug: string, file: string) => Promise<Uint8Array | "unreached" | null>;
}

const NETWORK: FontSource = {
  family: (slug) => fontsourceFamily(slug),
  file: (slug, file) => fontsourceFile(slug, file),
};

interface Kept {
  mediaType: string;
  bytes: Uint8Array;
}

/** `unreached` when the source did not answer: nothing is known of the family yet. */
type Read = Kept | "absent" | "unreached";

/** The files last served, so a board's live screens read a face from the database once. */
const HELD = new Map<string, Kept>();
const HELD_FILES = 256;
/** A larger file is read from the database each time: these hold tens of megabytes at most. */
const HELD_FILE_BYTES = 256 * 1024;
/**
 * The most kept in all. Every family a product's screens use is a few megabytes; past this a
 * file is still served, read from its source each time, so no one fills the database by asking
 * for every face of every family.
 */
const KEPT_BYTES = 1024 * 1024 * 1024;
/** The source's reads at once: a burst of made-up names holds no more requests than these. */
const ASKED_AT_ONCE = 12;
let asking = 0;
/** What a source lacked or did not answer for, not asked again before `until`. */
const MISSED = new Map<string, { kind: "absent" | "unreached"; until: number }>();
const MISSED_PATHS = 2048;
const ABSENT_MS = 10 * MINUTE;
const UNREACHED_MS = 30 * SECOND;
/** The reads on their way, so a page's requests for one file ask its source once. */
const READING = new Map<string, Promise<Read>>();

let source: FontSource | null = NETWORK;

/** Stands another source in, or none (`null`: only what is kept is served); answers how to undo it. */
export function replaceFontSource(next: FontSource | null): () => void {
  const before = source;
  const forget = () => {
    HELD.clear();
    MISSED.clear();
  };
  source = next;
  forget();
  return () => {
    source = before;
    forget();
  };
}

function bounded<T>(held: Map<string, T>, most: number, path: string, value: T): void {
  held.delete(path);
  held.set(path, value);
  const oldest = held.keys().next();
  if (held.size > most && !oldest.done) held.delete(oldest.value);
}

function hold(path: string, file: Kept): void {
  if (file.bytes.byteLength <= HELD_FILE_BYTES) bounded(HELD, HELD_FILES, path, file);
}

/** A file by its path: held, kept, or asked of the source and kept. */
function fileAt(path: string, ask: (from: FontSource) => Promise<Read>): Promise<Read> {
  const held = HELD.get(path);
  if (held) return Promise.resolve(held);
  const missed = MISSED.get(path);
  if (missed && missed.until > Date.now()) return Promise.resolve(missed.kind);
  const going = READING.get(path);
  if (going) return going;
  const started = (async (): Promise<Read> => {
    const stored = await findMirroredFont(path);
    if (stored) {
      hold(path, stored);
      return stored;
    }
    if (!source) return "absent";
    // Not remembered: the family is asked again at the next request, once the burst has passed.
    if (asking >= ASKED_AT_ONCE) return "unreached";
    asking += 1;
    const read = await ask(source).finally(() => {
      asking -= 1;
    });
    if (typeof read === "string") {
      const until = Date.now() + (read === "absent" ? ABSENT_MS : UNREACHED_MS);
      bounded(MISSED, MISSED_PATHS, path, { kind: read, until });
      return read;
    }
    if ((await mirroredFontBytes()) + read.bytes.byteLength <= KEPT_BYTES)
      await keepMirroredFont({ path, ...read });
    MISSED.delete(path);
    hold(path, read);
    return read;
  })().finally(() => READING.delete(path));
  READING.set(path, started);
  return started;
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FILE = /^([a-z0-9-]+)\.css$|^([a-z0-9-]+)\/([a-z0-9-]+\.woff2)$/;

function sheetOf(slug: string): Promise<Read> {
  return fileAt(`${slug}.css`, async (from) => {
    const found = await from.family(slug);
    return found.kind === "family"
      ? { mediaType: "text/css; charset=utf-8", bytes: new TextEncoder().encode(found.css) }
      : found.kind;
  });
}

const facesOf = (sheet: Kept) =>
  [...new TextDecoder().decode(sheet.bytes).matchAll(/url\(([a-z0-9-]+\/[a-z0-9-]+\.woff2)\)/g)]
    .map((match) => match[1] ?? "")
    .sort();

/** A font file by its path under `fonts/`: `inter.css`, `onest/onest-latin-wght-normal.woff2`. */
export async function fontFile(path: string): Promise<Kept | null> {
  const vendored = await catalogueFile(path);
  if (vendored) return vendored;
  const match = FILE.exec(path);
  if (!match) return null;
  const slug = match[1] ?? match[2] ?? "";
  // A catalogue family is its vendored files alone.
  if (FONT_FAMILIES.has(slug) || !SLUG.test(slug)) return null;
  const sheet = await sheetOf(slug);
  if (typeof sheet === "string") return null;
  if (match[1]) return sheet;
  // A face its family's sheet names, never another file of the package.
  if (!facesOf(sheet).includes(path)) return null;
  const file = match[3] ?? "";
  const face = await fileAt(path, async (from) => {
    const bytes = await from.file(slug, file);
    if (bytes === "unreached") return "unreached";
    return bytes ? { mediaType: "font/woff2", bytes } : "absent";
  });
  return typeof face === "string" ? null : face;
}

/** Every file of a family, for an export that copies the fonts its screens link. */
export async function familyFiles(slug: string): Promise<string[]> {
  if (FONT_FAMILIES.has(slug)) return catalogueFiles(slug);
  if (!SLUG.test(slug)) return [];
  const sheet = await sheetOf(slug);
  return typeof sheet === "string" ? [] : [`${slug}.css`, ...facesOf(sheet)];
}

/** The families checked for one screen: one that links more is not told which it mistyped. */
const CHECKED = 12;

/**
 * Of the families a screen names, those no source has, which its warnings name. A family whose
 * source did not answer is not said absent: nothing is known of it yet.
 */
export async function absentFonts(slugs: readonly string[]): Promise<Set<string>> {
  const absent = new Set<string>();
  await Promise.all(
    [...new Set(slugs)].slice(0, CHECKED).map(async (slug) => {
      if (FONT_FAMILIES.has(slug)) return;
      if (!SLUG.test(slug) || (await sheetOf(slug)) === "absent") absent.add(slug);
    }),
  );
  return absent;
}
