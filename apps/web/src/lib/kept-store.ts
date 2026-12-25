/** A tab of an older build is waited for this long at most to let a store go, in milliseconds. */
const BLOCKED_MS = 3000;

const settled = <T>(asked: IDBRequest<T>): Promise<T> =>
  new Promise((done, failed) => {
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => failed(asked.error);
  });

const ended = (tx: IDBTransaction): Promise<void> =>
  new Promise((done, failed) => {
    tx.oncomplete = () => done();
    tx.onerror = () => failed(tx.error);
    tx.onabort = () => failed(tx.error);
  });

function opened(name: string, made: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((done, failed) => {
    const asked = indexedDB.open(name, 1);
    asked.onupgradeneeded = () => made(asked.result);
    asked.onsuccess = () => {
      const db = asked.result;
      // Let go at once when a sign-out in any tab drops the store, or the drop waits for this tab.
      db.onversionchange = () => db.close();
      done(db);
    };
    asked.onerror = () => failed(asked.error);
    asked.onblocked = () => failed(new Error(`${name} is held by another tab`));
  });
}

/**
 * A store of this browser (IndexedDB) kept across visits, a cache of what the server holds: every
 * failure, a private window, a full disk or a browser with none, answers as nothing kept.
 */
export class KeptStore {
  readonly #db: Promise<IDBDatabase | null>;

  constructor(name: string, made: (db: IDBDatabase) => void) {
    this.#db = opened(name, made).catch(() => null);
  }

  async read<T>(store: string, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
    try {
      const db = await this.#db;
      return db && (await settled(ask(db.transaction(store, "readonly").objectStore(store))));
    } catch {
      return null;
    }
  }

  /** Whether what `work` wrote is kept. */
  async write(stores: string[], work: (tx: IDBTransaction) => void): Promise<boolean> {
    try {
      const db = await this.#db;
      if (!db) return false;
      const tx = db.transaction(stores, "readwrite");
      work(tx);
      await ended(tx);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * At sign-out: a store dropped whole, so the next person on this browser finds nothing of the
 * previous one's. Every tab lets it go as it is dropped; one that does not, of an older build, is
 * waited for `BLOCKED_MS` at most, the drop going through once it closes.
 */
export function forgetStore(name: string): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  return new Promise((done) => {
    const asked = indexedDB.deleteDatabase(name);
    asked.onsuccess = () => done();
    asked.onerror = () => done();
    asked.onblocked = () => setTimeout(done, BLOCKED_MS);
  });
}
