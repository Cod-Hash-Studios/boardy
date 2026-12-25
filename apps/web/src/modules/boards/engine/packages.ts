import type {
  PackageEntryDTO,
  PackageFilesDTO,
  PackageIndexDTO,
  ScreenPackagesDTO,
} from "@app/types/modules/screens/dto";
import { PACKAGE_LIMITS } from "@app/types/modules/screens/limits";
import {
  type DocumentKept,
  type FileKept,
  type Forgotten,
  type IndexKept,
  KEPT_SCREENS_BYTES,
  TOUCH_MS,
} from "@/lib/kept-screens";

/**
 * A screen's page kept on the machine and written into the screens' shell
 * (decision 0031). A page is laid from the shell only when its
 * document is kept at the key of the version the board shows, the files index is the one the board
 * names (`filesSeal`), and every file it names is kept: all or nothing. In any doubt, `shellFor()`
 * answers `null` and the page is laid from its address, as before.
 *
 * Two lanes read what is missing: the view's, the screens looked at, one screen a request, two at
 * once, sent at once; and the read ahead's, the rest of the page nearest first, in batches of 4,
 * 8, 16 then 32, one request at a time and none while the view's lane has one under way.
 *
 * Nothing is asked again at once: a read refused or unanswered stops every read for a while,
 * doubled at each failure in a row, and a screen whose read ended still missing waits too; after
 * `TRIES` such reads it stays on its address for the visit.
 */

/** The board's reads, as the API answers them. */
export interface PackageSource {
  packages(ids: readonly string[], ahead: boolean): Promise<ScreenPackagesDTO>;
  index(held?: PackageIndexDTO): Promise<PackageIndexDTO>;
  files(paths: readonly string[], ahead: boolean): Promise<PackageFilesDTO>;
}

/** What the machine keeps (`lib/kept-screens.ts`), or a stand-in for it. */
export interface PackageStore {
  held(): Promise<{ documents: DocumentKept[]; files: FileKept[] }>;
  index(board: string): Promise<IndexKept | null>;
  documentBytes(key: string): Promise<ArrayBuffer | null>;
  fileBytes(sha256: string): Promise<ArrayBuffer | null>;
  putDocument(document: DocumentKept, bytes: ArrayBuffer): Promise<boolean>;
  putFile(file: FileKept, bytes: ArrayBuffer): Promise<boolean>;
  putIndex(kept: IndexKept): Promise<boolean>;
  touch(screen: string, shas: readonly string[], at: number): Promise<boolean>;
  /** Past the bound, the least recently laid go; what went, and what the store weighs after. */
  trim(): Promise<Forgotten>;
}

/** What a shell takes from its board, its buffers transferred. */
export interface ShellPackage {
  type: "boardy:package";
  document: ArrayBuffer;
  files: { path: string; type: string; bytes: ArrayBuffer }[];
  /** The address of the moment of what it was not given: a video, a file past the bound. */
  base: string;
}

/** Each path a page names resolved: kept (its SHA-256), read from its address, or still missing. */
interface Plan {
  kept: { path: string; sha256: string; mediaType: string; size: number }[];
  missing: string[];
}

const SHEET_DEPTH = 3;
const VIEW_AT_ONCE = 2;
const BATCHES = [4, 8, 16, PACKAGE_LIMITS.screens];
/** After a read that failed, nothing is asked for this long, doubled at each failure in a row (ms). */
const AGAIN_MS = 2000;
const AGAIN_MOST_MS = 30_000;
/** A screen's reads that may end with its page still missing before it stays on its address. */
const TRIES = 3;

/** Decoded natively where the browser can (`Uint8Array.fromBase64`): a read ahead's answer weighs 2 MB. */
const native: { fromBase64?: (text: string) => Uint8Array } = Uint8Array;

const bytesOf = (base64: string): ArrayBuffer => {
  if (native.fromBase64) return native.fromBase64(base64).buffer as ArrayBuffer;
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
  return bytes.buffer;
};

export class ScreenPackages {
  #index: PackageIndexDTO | null = null;
  #byPath = new Map<string, PackageEntryDTO>();
  #fonts: Record<string, string | null> = {};
  #documents = new Map<string, DocumentKept>();
  #files = new Map<string, FileKept>();
  #seal: string | null = null;
  #opened: Promise<void>;
  /** Keys whose page could not be written from the machine: from their address until they change. */
  #failed = new Set<string>();
  #view: readonly string[] = [];
  #ahead: readonly string[] = [];
  #viewBusy = new Set<string>();
  #aheadBusy = false;
  #batch = 0;
  #indexing: Promise<void> | null = null;
  #closed = false;
  /** Reads of each screen that ended with its page still missing, and when it may be read again. */
  #tries = new Map<string, number>();
  #notBefore = new Map<string, number>();
  /** Failures in a row, and until when nothing is asked after the last. */
  #failures = 0;
  #pausedUntil = 0;
  #wakeAt = Number.POSITIVE_INFINITY;
  #wakeTimer: ReturnType<typeof setTimeout> | undefined;
  #indexTries = 0;
  #reindexTimer: ReturnType<typeof setTimeout> | undefined;
  /** A file the store would not take: nothing more is kept this visit. */
  #full = false;
  /**
   * Paths read from their address until the next index: gone since the index was read, written
   * since (another SHA-256), or past what the store took.
   */
  #absent = new Set<string>();
  /** What the machine keeps, in bytes, as this board last knew it. */
  #bytes = 0;
  #trimming = false;
  readonly #againMs: number;

  readonly board: string;
  readonly source: PackageSource;
  readonly store: PackageStore;
  /** The version the board shows of a screen, and its address of the moment. */
  readonly screenOf: (id: string) => { version: string; url: string } | null;
  /** A page laid from the shell whose files changed: laid again, from the shell or its address. */
  readonly onStale: (id: string) => void;
  /** Pages now complete on the machine: laid from the shell at the next look. */
  readonly onReady: () => void;

  constructor(
    board: string,
    source: PackageSource,
    store: PackageStore,
    screenOf: (id: string) => { version: string; url: string } | null,
    onStale: (id: string) => void = () => undefined,
    onReady: () => void = () => undefined,
    againMs = AGAIN_MS,
  ) {
    this.board = board;
    this.source = source;
    this.store = store;
    this.screenOf = screenOf;
    this.onStale = onStale;
    this.onReady = onReady;
    this.#againMs = againMs;
    this.#opened = this.#open();
  }

  async #open(): Promise<void> {
    const [held, kept] = await Promise.all([this.store.held(), this.store.index(this.board)]);
    for (const one of held.documents) this.#documents.set(one.screen, one);
    for (const one of held.files) this.#files.set(one.sha256, one);
    for (const one of [...held.documents, ...held.files]) this.#bytes += one.size;
    if (kept) this.#takeIndex(kept.index, kept.fonts);
    this.#bound();
    this.#pump();
  }

  /** Read once the store's contents are known. */
  get opened(): Promise<void> {
    return this.#opened;
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#wakeTimer);
    clearTimeout(this.#reindexTimer);
  }

  #takeIndex(index: PackageIndexDTO, fonts: Record<string, string | null>): void {
    this.#index = index;
    this.#absent = new Set();
    this.#byPath = new Map(index.files.map((entry) => [entry.path, entry]));
    this.#fonts = fonts;
  }

  /** The board's `filesSeal`: when it moves, the index is read again before any page is laid from it. */
  setSeal(seal: string): void {
    if (seal === this.#seal) return;
    this.#seal = seal;
    void this.#opened.then(() => this.#reindex());
  }

  async #reindex(): Promise<void> {
    if (this.#indexing || this.#closed || !this.#seal || this.#index?.seal === this.#seal) return;
    clearTimeout(this.#reindexTimer);
    const asked = this.#seal;
    const laid = new Map([...this.#documents.keys()].map((id) => [id, this.#shasOf(id)]));
    this.#indexing = (async () => {
      try {
        const index = await this.source.index(this.#index ?? undefined);
        this.#takeIndex(index, this.#fonts);
        await this.store.putIndex({ board: this.board, index, fonts: this.#fonts });
        this.#indexFailed = false;
        this.#indexTries = 0;
        this.#failures = 0;
      } catch {
        // Unread: no page is laid from the machine, nor waits for it, until it is.
        this.#indexFailed = true;
      }
    })();
    await this.#indexing;
    this.#indexing = null;
    for (const [id, before] of laid) if (before !== this.#shasOf(id)) this.onStale(id);
    if (this.#indexFailed) {
      // Read again once the pause is over, a few times at most.
      this.#pause();
      if (++this.#indexTries < TRIES) this.#indexAgain();
      return;
    }
    // The board's seal moved while the index was read: read again. An index the board has not
    // caught up with is not read again: the board's next seal reads it (`setSeal()`).
    if (this.#seal !== asked) void this.#reindex();
    else {
      this.#pump();
      // Pages kept complete under it are laid from the shell at once, and the shell is loaded.
      this.onReady();
    }
  }

  /** The files a kept page names, as their SHA-256s: what says it changed. */
  #shasOf(id: string): string {
    const document = this.#documents.get(id);
    if (!document) return "";
    const plan = this.#plan(document.names);
    return `${plan.kept.map((one) => `${one.path}:${one.sha256}`).join(",")}|${plan.missing.join(",")}`;
  }

  #plan(names: readonly string[]): Plan {
    const plan: Plan = { kept: [], missing: [] };
    const seen = new Set<string>();
    let level: readonly string[] = names;
    for (let depth = 0; depth <= SHEET_DEPTH && level.length > 0; depth++) {
      const next: string[] = [];
      for (const path of level) {
        if (seen.has(path)) continue;
        seen.add(path);
        if (this.#absent.has(path)) continue;
        const entry = this.#byPath.get(path);
        const font = path.startsWith("fonts/") ? this.#fonts[path] : undefined;
        if (entry) {
          // A video, or a file past the bound kept: read from its address.
          if (entry.mediaType.startsWith("video/") || entry.size > PACKAGE_LIMITS.fileBytes)
            continue;
          this.#planFile(plan, path, entry.sha256, next);
        } else if (path.startsWith("fonts/")) {
          if (font === undefined) plan.missing.push(path);
          else if (font !== null) this.#planFile(plan, path, font, next);
        }
        // Anything else, its origin's or unknown to the index, is read from its address.
      }
      level = next;
    }
    return plan;
  }

  #planFile(plan: Plan, path: string, sha256: string, next: string[]): void {
    const file = this.#files.get(sha256);
    if (!file) {
      plan.missing.push(path);
      return;
    }
    plan.kept.push({ path, sha256, mediaType: file.mediaType, size: file.size });
    next.push(...file.names);
  }

  /** The key a screen's document must stand at to be laid, or `null` while the index is not the board's. */
  #keyOf(id: string): string | null {
    const screen = this.screenOf(id);
    if (!screen || !this.#index || this.#index.seal !== this.#seal) return null;
    return `${id}@${screen.version}.${this.#index.tag}`;
  }

  /** The shell's address when the screen's page is on the machine and current; `null` otherwise. */
  shellFor(id: string): string | null {
    const key = this.#keyOf(id);
    const document = this.#documents.get(id);
    const screen = this.screenOf(id);
    if (!key || !screen || !this.#index || document?.key !== key || this.#failed.has(key))
      return null;
    const plan = this.#plan(document.names);
    if (plan.missing.length > 0) return null;
    const weight = plan.kept.reduce((sum, one) => sum + one.size, 0);
    if (weight > PACKAGE_LIMITS.pageBytes) return null;
    return new URL(this.#index.shell, screen.url).href;
  }

  /** The shell's address once the index is read, resolved against a screen's address of the moment. */
  shellAddress(): string | null {
    const id = this.#view[0] ?? this.#ahead[0];
    const screen = id ? this.screenOf(id) : null;
    return this.#index && screen ? new URL(this.#index.shell, screen.url).href : null;
  }

  /** What the shell of a screen's frame takes, read from the machine; `null` if any of it is gone. */
  async packageOf(id: string): Promise<ShellPackage | null> {
    const document = this.#documents.get(id);
    const screen = this.screenOf(id);
    if (!document || !screen || !this.shellFor(id)) return null;
    const plan = this.#plan(document.names);
    const [bytes, ...files] = await Promise.all([
      this.store.documentBytes(document.key),
      ...plan.kept.map((one) => this.store.fileBytes(one.sha256)),
    ]);
    if (!bytes || files.some((one) => !one)) return null;
    this.#touch(document, plan.kept);
    return {
      type: "boardy:package",
      document: bytes,
      files: plan.kept.map((one, at) => ({
        path: one.path,
        type: one.mediaType,
        bytes: files[at] as ArrayBuffer,
      })),
      base: new URL(".", screen.url).href,
    };
  }

  /** A page laid from the machine, marked used once in `TOUCH_MS` at most: last to go past the bound. */
  #touch(document: DocumentKept, kept: Plan["kept"]): void {
    const now = Date.now();
    const files = kept.flatMap((one) => this.#files.get(one.sha256) ?? []);
    if ([document, ...files].every((one) => now - one.used < TOUCH_MS)) return;
    for (const one of [document, ...files]) one.used = now;
    void this.store.touch(
      document.screen,
      files.map((one) => one.sha256),
      now,
    );
  }

  /** Past the store's bound, the least recently laid go, and are no longer counted as kept here. */
  #bound(): void {
    if (this.#trimming || this.#bytes <= KEPT_SCREENS_BYTES) return;
    this.#trimming = true;
    void this.store
      .trim()
      .then((gone) => {
        for (const one of gone.documents)
          if (this.#documents.get(one.screen)?.key === one.key) this.#documents.delete(one.screen);
        for (const one of gone.files) this.#files.delete(one.sha256);
        if (gone.documents.length + gone.files.length > 0) this.#complete.clear();
        this.#bytes = gone.weight;
      })
      .finally(() => {
        this.#trimming = false;
      });
  }

  /** A page the shell could not write (`boardy:fallback`): laid from its address until its key moves. */
  failed(id: string): void {
    const key = this.#documents.get(id)?.key;
    if (key) this.#failed.add(key);
  }

  /**
   * The screens a person looks at, the one under the pointer first then those in view nearest the
   * middle, and the rest of the page nearest first: what is missing of them is read in that order.
   */
  want(view: readonly string[], ahead: readonly string[], resting = true): void {
    this.#view = view;
    this.#ahead = ahead;
    this.#resting = resting;
    if (resting) for (const go of this.#rested.splice(0)) go();
    this.#pump();
  }

  /** Whether the view rests: the read ahead neither asks nor decodes while it moves. */
  #resting = true;
  #rested: (() => void)[] = [];

  #rest(): Promise<void> {
    return this.#resting ? Promise.resolve() : new Promise((go) => this.#rested.push(go));
  }

  /** The screens found complete, by the key and the index they were found complete under. */
  #complete = new Map<string, string>();

  /** Screens whose read failed in this visit: read from their address until the board opens again. */
  #unread = new Set<string>();
  #indexFailed = false;

  /** Whether a screen's page is on its way to the machine: wanted, readable, not yet complete. */
  coming(id: string): boolean {
    return (
      !this.#closed &&
      !this.#full &&
      !this.#indexFailed &&
      !this.#unread.has(id) &&
      // Its index on its way counts: at a first visit, it is read as the board opens.
      this.#seal !== null &&
      this.#needs(id)
    );
  }

  /** Whether the view's lane reads the screen's page now, or will as the index it waits for is read. */
  reading(id: string): boolean {
    return this.#viewBusy.has(id) || (this.#indexing !== null && this.#view.includes(id));
  }

  /** Whether the pump may read the screen now; one waiting after a read that ended missing, not yet. */
  #due(id: string, now: number): boolean {
    if (this.#unread.has(id)) return false;
    const at = this.#notBefore.get(id) ?? 0;
    if (at <= now) return true;
    this.#wake(at);
    return false;
  }

  /** The pump, run again at `at`, or sooner if already due sooner. */
  #wake(at: number): void {
    if (at >= this.#wakeAt) return;
    clearTimeout(this.#wakeTimer);
    this.#wakeAt = at;
    this.#wakeTimer = setTimeout(
      () => {
        this.#wakeAt = Number.POSITIVE_INFINITY;
        this.#pump();
      },
      Math.max(0, at - Date.now()),
    );
  }

  #needs(id: string): boolean {
    const key = this.#keyOf(id);
    if (!key) return this.screenOf(id) !== null;
    const under = `${key}|${this.#index?.seal}`;
    // Read at every look, every 90 ms in a gesture: a page found complete is not planned again.
    if (this.#complete.get(id) === under) return false;
    const document = this.#documents.get(id);
    const needs = document?.key !== key || this.#plan(document.names).missing.length > 0;
    if (!needs) this.#complete.set(id, under);
    return needs;
  }

  #pump(): void {
    if (this.#closed || this.#full || !this.#index || this.#index.seal !== this.#seal) return;
    const now = Date.now();
    if (now < this.#pausedUntil) {
      this.#wake(this.#pausedUntil);
      return;
    }
    for (const id of this.#view) {
      if (this.#viewBusy.size >= VIEW_AT_ONCE) break;
      if (this.#viewBusy.has(id) || !this.#needs(id) || !this.#due(id, now)) continue;
      this.#viewBusy.add(id);
      void this.#read([id], false).finally(() => {
        this.#viewBusy.delete(id);
        this.#pump();
      });
    }
    // The read ahead sends nothing while the view's lane has a request under way, nor while the
    // view moves: its answers, two megabytes, are read on the thread the gesture draws on.
    if (this.#aheadBusy || this.#viewBusy.size > 0 || !this.#resting) return;
    const size = BATCHES[Math.min(this.#batch, BATCHES.length - 1)] ?? PACKAGE_LIMITS.screens;
    const batch: string[] = [];
    for (const id of this.#ahead) {
      if (batch.length >= size) break;
      if (!this.#viewBusy.has(id) && this.#needs(id) && this.#due(id, now)) batch.push(id);
    }
    if (batch.length === 0) return;
    this.#aheadBusy = true;
    this.#batch++;
    void this.#read(batch, true).finally(() => {
      this.#aheadBusy = false;
      this.#pump();
    });
  }

  /** Reads what is missing of the screens: their documents, then their files, until none is. */
  async #read(ids: readonly string[], ahead: boolean): Promise<void> {
    let failed = false;
    /** A read ahead that gave the link to the view's lane: neither a failure nor a try. */
    let yielded = false;
    try {
      const wanted = ids.filter((id) => {
        const key = this.#keyOf(id);
        return key && this.#documents.get(id)?.key !== key;
      });
      if (wanted.length > 0) {
        const answer = await this.source.packages(wanted, ahead);
        if (ahead) await this.#rest();
        // Gone from the board: its page is not asked again this visit.
        for (const id of answer.absent) this.#unread.add(id);
        for (const one of answer.packages) {
          const bytes = bytesOf(one.document);
          const kept: DocumentKept = {
            screen: one.screenId,
            key: one.key,
            names: one.names,
            size: bytes.byteLength,
            used: Date.now(),
          };
          const old = this.#documents.get(one.screenId);
          if (!(await this.store.putDocument(kept, bytes))) {
            this.#full = true;
            return;
          }
          this.#documents.set(one.screenId, kept);
          // The version it replaced went in the same transaction.
          this.#bytes += kept.size - (old?.size ?? 0);
        }
      }
      for (let round = 0; round < 8; round++) {
        if (this.#closed || this.#full) return;
        if (ahead && this.#viewBusy.size > 0) {
          yielded = true;
          return;
        }
        const missing = [
          ...new Set(
            ids.flatMap((id) => {
              const document = this.#documents.get(id);
              return document && document.key === this.#keyOf(id)
                ? this.#plan(document.names).missing
                : [];
            }),
          ),
        ].slice(0, PACKAGE_LIMITS.files);
        if (missing.length === 0) return;
        const answer = await this.source.files(missing, ahead);
        if (ahead) await this.#rest();
        for (const path of answer.absent)
          if (path.startsWith("fonts/")) this.#fonts[path] = null;
          else this.#absent.add(path);
        for (const one of answer.files) {
          const bytes = bytesOf(one.data);
          const file: FileKept = {
            sha256: one.sha256,
            mediaType: one.mediaType,
            names: one.names,
            size: bytes.byteLength,
            used: Date.now(),
          };
          const had = this.#files.has(one.sha256);
          if (!(await this.store.putFile(file, bytes))) {
            this.#full = true;
            return;
          }
          this.#files.set(one.sha256, file);
          if (!had) this.#bytes += file.size;
          if (one.path.startsWith("fonts/")) this.#fonts[one.path] = one.sha256;
          // Written since the index was read: its address, until the index that names it.
          else if (this.#byPath.get(one.path)?.sha256 !== one.sha256) this.#absent.add(one.path);
        }
        if (answer.absent.length > 0 || answer.files.some((one) => one.path.startsWith("fonts/")))
          await this.store.putIndex({
            board: this.board,
            index: this.#index as PackageIndexDTO,
            fonts: this.#fonts,
          });
        this.#bound();
        if (answer.files.length === 0 && answer.absent.length === 0) return;
      }
    } catch {
      // Unanswered or refused (offline, a 429, a 500): nothing is asked for a while, more after each.
      failed = true;
      this.#pause();
    } finally {
      if (!failed) this.#failures = 0;
      if (!yielded) this.#tried(ids);
      if (failed || ids.some((id) => !this.#needs(id))) this.onReady();
    }
  }

  /** The index read again once the pause is over. */
  #indexAgain(): void {
    this.#reindexTimer = setTimeout(
      () => {
        if (Date.now() < this.#pausedUntil) this.#indexAgain();
        else void this.#reindex();
      },
      Math.max(0, this.#pausedUntil - Date.now()),
    );
  }

  /** After a read refused or unanswered: nothing asked for a while, longer at each in a row. */
  #pause(): void {
    this.#failures++;
    this.#pausedUntil =
      Date.now() + Math.min(this.#againMs * 2 ** (this.#failures - 1), AGAIN_MOST_MS);
  }

  /** The screens a read ended still missing: read again later, then from their address for good. */
  #tried(ids: readonly string[]): void {
    for (const id of ids) {
      // Its index moved under the read: neither found missing nor complete, read again as it lands.
      if (this.#unread.has(id) || !this.#keyOf(id) || !this.#needs(id)) continue;
      const tries = (this.#tries.get(id) ?? 0) + 1;
      this.#tries.set(id, tries);
      if (tries >= TRIES) this.#unread.add(id);
      else this.#notBefore.set(id, Date.now() + this.#againMs * 2 ** (tries - 1));
    }
  }
}
