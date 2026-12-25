import type { PackageIndexDTO } from "@app/types/modules/screens/dto";
import { forgetStore, KeptStore } from "@/lib/kept-store";

/**
 * Screens' pages kept on the machine (decision 0031): a read-only
 * mirror of what the API answered, never changed in place. A document by its screen, a file by its
 * SHA-256, a board's files index; their bytes apart, read only to lay a page. No signed address is
 * ever kept. Every failure answers "nothing kept": the page is then read from its address.
 *
 * Untrusted HTML at rest: its bytes stay bytes. Nothing here decodes them to text.
 */
const NAME = "boardy-screens";
const DOCUMENTS = "documents";
const FILES = "files";
const INDEXES = "indexes";
const BYTES = "bytes";

/** What the machine keeps of screens' pages, in bytes: past it, the least recently laid go. */
export const KEPT_SCREENS_BYTES = 1024 ** 3;
/** Trimmed down to this share of the bound, so the next page kept does not trim again at once. */
const TRIMMED_TO = 0.9;
/** A page laid is marked as such once this long at most, in milliseconds, so laying writes little. */
export const TOUCH_MS = 6 * 3600 * 1000;

export interface DocumentKept {
  screen: string;
  key: string;
  names: string[];
  size: number;
  /** When its page was last laid or kept, in milliseconds since the epoch. */
  used: number;
}

export interface FileKept {
  sha256: string;
  mediaType: string;
  names: string[];
  size: number;
  used: number;
}

export interface IndexKept {
  board: string;
  index: PackageIndexDTO;
  /** A font's SHA-256 by its path, or `null` for one its origin does not serve. */
  fonts: Record<string, string | null>;
}

const documentBytes = (key: string) => `d:${key}`;
const fileBytes = (sha256: string) => `f:${sha256}`;

export class KeptScreens {
  readonly #store = new KeptStore(NAME, (db) => {
    db.createObjectStore(DOCUMENTS, { keyPath: "screen" });
    db.createObjectStore(FILES, { keyPath: "sha256" });
    db.createObjectStore(INDEXES, { keyPath: "board" });
    db.createObjectStore(BYTES);
  });

  /** What is kept of documents and files, without their bytes: read once as a board opens. */
  async held(): Promise<{ documents: DocumentKept[]; files: FileKept[] }> {
    const [documents, files] = await Promise.all([
      this.#store.read<DocumentKept[]>(DOCUMENTS, (os) => os.getAll()),
      this.#store.read<FileKept[]>(FILES, (os) => os.getAll()),
    ]);
    return { documents: documents ?? [], files: files ?? [] };
  }

  index(board: string): Promise<IndexKept | null> {
    return this.#store
      .read<IndexKept | undefined>(INDEXES, (os) => os.get(board))
      .then((kept) => kept ?? null);
  }

  documentBytes(key: string): Promise<ArrayBuffer | null> {
    return this.#store
      .read<ArrayBuffer | undefined>(BYTES, (os) => os.get(documentBytes(key)))
      .then((bytes) => bytes ?? null);
  }

  fileBytes(sha256: string): Promise<ArrayBuffer | null> {
    return this.#store
      .read<ArrayBuffer | undefined>(BYTES, (os) => os.get(fileBytes(sha256)))
      .then((bytes) => bytes ?? null);
  }

  /**
   * A document and its bytes, in one transaction: kept whole or not at all, and the version it
   * replaces dropped in the same, so a screen an agent writes all day is kept once.
   */
  putDocument(document: DocumentKept, bytes: ArrayBuffer): Promise<boolean> {
    return this.#store.write([DOCUMENTS, BYTES], (tx) => {
      const documents = tx.objectStore(DOCUMENTS);
      const had = documents.get(document.screen);
      had.onsuccess = () => {
        const old = had.result as DocumentKept | undefined;
        if (old && old.key !== document.key) tx.objectStore(BYTES).delete(documentBytes(old.key));
      };
      tx.objectStore(BYTES).put(bytes, documentBytes(document.key));
      documents.put(document);
    });
  }

  putFile(file: FileKept, bytes: ArrayBuffer): Promise<boolean> {
    return this.#store.write([FILES, BYTES], (tx) => {
      tx.objectStore(BYTES).put(bytes, fileBytes(file.sha256));
      tx.objectStore(FILES).put(file);
    });
  }

  putIndex(kept: IndexKept): Promise<boolean> {
    return this.#store.write([INDEXES], (tx) => {
      tx.objectStore(INDEXES).put(kept);
    });
  }

  /** A page laid: its document and its files marked used `at`, last to go past the bound. */
  touch(screen: string, shas: readonly string[], at: number): Promise<boolean> {
    return this.#store.write([DOCUMENTS, FILES], (tx) => {
      const mark = (store: string, key: string) => {
        const into = tx.objectStore(store);
        const had = into.get(key);
        had.onsuccess = () => {
          if (had.result) into.put({ ...(had.result as DocumentKept | FileKept), used: at });
        };
      };
      mark(DOCUMENTS, screen);
      for (const sha256 of shas) mark(FILES, sha256);
    });
  }

  /** Past the bound, what `toForget()` names goes, bytes and all; what went, and what it weighs after. */
  async trim(bound = KEPT_SCREENS_BYTES): Promise<Forgotten> {
    const [held, indexes] = await Promise.all([
      this.held(),
      this.#store.read<IndexKept[]>(INDEXES, (os) => os.getAll()),
    ]);
    const forget = toForget(held, indexes ?? [], bound);
    if (forget.documents.length === 0 && forget.files.length === 0) return forget;
    const went = await this.#store.write([DOCUMENTS, FILES, BYTES], (tx) => {
      const documents = tx.objectStore(DOCUMENTS);
      for (const one of forget.documents) {
        const had = documents.get(one.screen);
        had.onsuccess = () => {
          // Kept again since it was read, in this tab or another: the version kept stays.
          if ((had.result as DocumentKept | undefined)?.key !== one.key) return;
          documents.delete(one.screen);
          tx.objectStore(BYTES).delete(documentBytes(one.key));
        };
      }
      for (const one of forget.files) {
        tx.objectStore(FILES).delete(one.sha256);
        tx.objectStore(BYTES).delete(fileBytes(one.sha256));
      }
    });
    if (went) return forget;
    const weight = [...forget.documents, ...forget.files].reduce((sum, one) => sum + one.size, 0);
    return { documents: [], files: [], weight: forget.weight + weight };
  }
}

export interface Forgotten {
  documents: DocumentKept[];
  files: FileKept[];
  /** What the store weighs once they went, in bytes. */
  weight: number;
}

/**
 * What goes for the store to weigh `TRIMMED_TO` of its bound once past it: first the files no
 * kept page names, then documents and files alike, the least recently laid first. A file is named
 * when a kept document, or a file so named, names a path some board's index or fonts map to it: a
 * document does not say its board, so every board's index is read.
 */
export function toForget(
  held: { documents: readonly DocumentKept[]; files: readonly FileKept[] },
  indexes: readonly IndexKept[],
  bound: number,
): Forgotten {
  let weight = 0;
  for (const one of held.documents) weight += one.size;
  for (const one of held.files) weight += one.size;
  const forget: Forgotten = { documents: [], files: [], weight };
  if (weight <= bound) return forget;
  const shasOf = new Map<string, string[]>();
  const map = (path: string, sha256: string) => {
    const shas = shasOf.get(path);
    if (shas) shas.push(sha256);
    else shasOf.set(path, [sha256]);
  };
  for (const kept of indexes) {
    for (const entry of kept.index.files) map(entry.path, entry.sha256);
    for (const [path, sha256] of Object.entries(kept.fonts)) if (sha256) map(path, sha256);
  }
  const files = new Map(held.files.map((one) => [one.sha256, one]));
  const named = new Set<string>();
  const paths = held.documents.flatMap((one) => one.names);
  for (let path = paths.pop(); path !== undefined; path = paths.pop())
    for (const sha256 of shasOf.get(path) ?? []) {
      if (named.has(sha256)) continue;
      named.add(sha256);
      paths.push(...(files.get(sha256)?.names ?? []));
    }
  const byUse = (a: { used: number }, b: { used: number }) => a.used - b.used;
  const order: ({ document: DocumentKept } | { file: FileKept })[] = [
    ...held.files
      .filter((one) => !named.has(one.sha256))
      .sort(byUse)
      .map((file) => ({ file })),
    ...[
      ...held.documents.map((document) => ({ document, used: document.used })),
      ...held.files
        .filter((one) => named.has(one.sha256))
        .map((file) => ({ file, used: file.used })),
    ]
      .sort(byUse)
      .map((one) => ("document" in one ? { document: one.document } : { file: one.file })),
  ];
  for (const one of order) {
    if (forget.weight <= bound * TRIMMED_TO) break;
    if ("document" in one) {
      forget.documents.push(one.document);
      forget.weight -= one.document.size;
    } else {
      forget.files.push(one.file);
      forget.weight -= one.file.size;
    }
  }
  return forget;
}

export function keptScreens(): KeptScreens | null {
  return typeof indexedDB === "undefined" ? null : new KeptScreens();
}

/** At sign-out: no page kept outlives its person. */
export const forgetKeptScreens = (): Promise<void> => forgetStore(NAME);
