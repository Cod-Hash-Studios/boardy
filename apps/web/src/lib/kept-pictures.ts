/**
 * The pictures of the screens this browser has shown, kept across visits (IndexedDB), so a board
 * seen before draws them with no request: a screen's address is signed again every half hour,
 * which empties the browser's own cache of it, and a board of a thousand screens then asks for a
 * thousand pictures again, each a round trip to the server.
 *
 * Two copies of a screen, each under its screen's id and the drawing it shows (`version`): `far`,
 * its small copy, read for a whole page at once as it opens; `near`, the widest sharp copy made of
 * it so far, read one at a time as its screen comes close. Each is the file the canvas's worker
 * read (`canvas/tile.worker.ts`).
 *
 * Every failure is the cache's own and answers as "nothing kept": a private window, a full disk
 * or a browser with no store draws the board from the network, as before.
 */
import { forgetStore, KeptStore } from "@/lib/kept-store";

const NAME = "boardy-pictures";
const FAR = "far";
const NEAR = "near";
/** The sharp copies kept, in bytes of their files: past it, the least recently shown go. */
export const KEPT_NEAR_BYTES = 400 * 1024 * 1024;
/** A copy not shown for this long is dropped, in milliseconds: thirty days. */
const UNUSED_MS = 30 * 24 * 3600 * 1000;
/** A copy shown is marked as such once this long at most, in milliseconds, so reading writes little. */
const TOUCH_MS = 6 * 3600 * 1000;
/** Between two writes of what was queued, in milliseconds. */
const FLUSH_MS = 400;

export interface FarCopy {
  version: string;
  blob: Blob;
  /** Its width, in pixels: a copy cut from a page's far view is narrower than one made from a thumbnail. */
  width: number;
}

export interface NearCopy extends FarCopy {
  /**
   * A narrower copy beside it, for a screen seen at a middling size: decoding the widest one to
   * show a few hundred pixels cost a large picture's decoding for every screen a view held.
   */
  mid?: { blob: Blob; width: number } | null;
}

/** What is kept of a screen's sharp copy, its file left aside. */
export interface NearKept {
  version: string;
  width: number;
  bytes: number;
}

interface FarRow extends FarCopy {
  screen: string;
  page: string;
  used: number;
}

interface NearRow extends FarRow, NearCopy {
  bytes: number;
}

type Row = FarRow | NearRow;

export class KeptPictures {
  readonly #store = new KeptStore(NAME, (db) => {
    for (const name of [FAR, NEAR]) {
      const store = db.createObjectStore(name, { keyPath: "screen" });
      store.createIndex("page", "page");
      store.createIndex("used", "used");
    }
  });
  readonly #queued = new Map<string, { store: string; row: Row }>();
  readonly #touched = new Map<string, string>();
  #flush: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    void this.trim();
  }

  /** A page's small copies, by screen: one read for the whole page. */
  async far(page: string): Promise<Map<string, FarCopy>> {
    const kept = new Map<string, FarCopy>();
    const rows = await this.#store.read<FarRow[]>(FAR, (store) => store.index("page").getAll(page));
    const now = Date.now();
    for (const row of rows ?? []) {
      kept.set(row.screen, { version: row.version, blob: row.blob, width: row.width ?? 0 });
      if (now - row.used > TOUCH_MS) this.#touch(FAR, row.screen);
    }
    return kept;
  }

  /** A screen's widest sharp copy, or null with none. */
  async near(screen: string): Promise<NearCopy | null> {
    const row = await this.#store.read<NearRow | undefined>(NEAR, (store) => store.get(screen));
    if (!row) return null;
    if (Date.now() - row.used > TOUCH_MS) this.#touch(NEAR, screen);
    return {
      version: row.version,
      blob: row.blob,
      width: row.width,
      mid: row.mid ?? null,
    };
  }

  /**
   * What is kept of a page's sharp copies, by screen, their files left aside: which a page reads
   * ahead skips, so a visit goes on from where the last one stopped.
   */
  async nearOf(page: string): Promise<Map<string, NearKept>> {
    const kept = new Map<string, NearKept>();
    const rows = await this.#store.read<NearRow[]>(NEAR, (store) =>
      store.index("page").getAll(page),
    );
    for (const row of rows ?? [])
      kept.set(row.screen, {
        version: row.version,
        width: row.width,
        bytes: row.bytes,
      });
    return kept;
  }

  /** Kept in place of a narrower copy or of another drawing's; a wider one of the same drawing stays. */
  keepFar(page: string, screen: string, copy: FarCopy): void {
    this.#queue(FAR, { screen, page, used: Date.now(), ...copy });
  }

  keepNear(page: string, screen: string, copy: NearCopy): void {
    const bytes = copy.blob.size + (copy.mid?.blob.size ?? 0);
    this.#queue(NEAR, { screen, page, used: Date.now(), bytes, ...copy });
  }

  /**
   * A page as it stands now: the copies of a screen it no longer holds, or of a drawing it no
   * longer shows, are dropped.
   */
  prune(page: string, versions: ReadonlyMap<string, string>): void {
    void this.#store.write([FAR, NEAR], (tx) => {
      for (const name of [FAR, NEAR]) {
        const walk = tx.objectStore(name).index("page").openCursor(page);
        walk.onsuccess = () => {
          const at = walk.result;
          if (!at) return;
          const row = at.value as Row;
          if (versions.get(row.screen) !== row.version) at.delete();
          at.continue();
        };
      }
    });
  }

  #queue(store: string, row: Row): void {
    this.#queued.set(`${store}:${row.screen}`, { store, row });
    this.#soon();
  }

  #touch(store: string, screen: string): void {
    this.#touched.set(`${store}:${screen}`, store);
    this.#soon();
  }

  /** Once what is queued is written. */
  async #flushed(): Promise<void> {
    if (this.#flush === undefined) return;
    clearTimeout(this.#flush);
    this.#flush = undefined;
    await this.#writeQueued();
  }

  #soon(): void {
    this.#flush ??= setTimeout(() => {
      this.#flush = undefined;
      void this.#writeQueued();
    }, FLUSH_MS);
  }

  async #writeQueued(): Promise<void> {
    const rows = [...this.#queued.values()];
    const touched = [...this.#touched];
    this.#queued.clear();
    this.#touched.clear();
    await this.#store.write([FAR, NEAR], (tx) => {
      const now = Date.now();
      for (const { store, row } of rows) {
        const into = tx.objectStore(store);
        const had = into.get(row.screen);
        had.onsuccess = () => {
          const kept = had.result as Row | undefined;
          const wider = kept?.version === row.version && (kept.width ?? 0) >= row.width;
          if (!wider) into.put(row);
        };
      }
      for (const [key, store] of touched) {
        const into = tx.objectStore(store);
        const had = into.get(key.slice(store.length + 1));
        had.onsuccess = () => {
          if (had.result) into.put({ ...(had.result as Row), used: now });
        };
      }
    });
  }

  /**
   * The copies shown too long ago go, then the sharp ones past the store's bound, the least
   * recently shown first: once per visit, and once a page has read its pictures ahead.
   */
  async trim(): Promise<void> {
    // What is still queued lands first, so it is counted, and as recently shown.
    await this.#flushed();
    const old = IDBKeyRange.upperBound(Date.now() - UNUSED_MS);
    await this.#store.write([FAR, NEAR], (tx) => {
      for (const name of [FAR, NEAR]) {
        const walk = tx.objectStore(name).index("used").openCursor(old);
        walk.onsuccess = () => {
          walk.result?.delete();
          walk.result?.continue();
        };
      }
      let held = 0;
      const recent = tx.objectStore(NEAR).index("used").openCursor(null, "prev");
      recent.onsuccess = () => {
        const at = recent.result;
        if (!at) return;
        held += (at.value as NearRow).bytes;
        if (held > KEPT_NEAR_BYTES) at.delete();
        at.continue();
      };
    });
  }
}

/** The store, or null where the browser has none (a test's document, an old browser). */
export function keptPictures(): KeptPictures | null {
  return typeof indexedDB === "undefined" ? null : new KeptPictures();
}

/** Every picture kept, dropped: the session's end (`clearClientState`). */
export const forgetKeptPictures = (): Promise<void> => forgetStore(NAME);
