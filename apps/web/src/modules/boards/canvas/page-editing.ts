import type { BoardItem } from "@app/canvas/model/board-item";
import { changedFields, withFieldsOf } from "@app/canvas/model/diff";
import { RecordStore } from "@app/canvas/model/record-store";
import type { Editor } from "@app/canvas/tools/editor";
import type { Follower } from "@app/canvas/tools/tool";
import type { ApplyResult, PageSnapshot, PageStore } from "../engine/page-store";
import { screenItemOf } from "./page-ranks";
import { changesOf, keeping, keptFrom, overlaid, recordOf } from "./page-records";

/**
 * The records an editor works on, held level with a page: what others change comes in at once, in the
 * middle of a gesture too, and what this person changes leaves by the page's own door, `apply()`, one
 * batch once the gesture ends. The page then has the last word: what it refused, or cannot hold, goes
 * back to what it was.
 */
export class PageEditing {
  readonly store = new RecordStore<BoardItem>();
  readonly #pages: PageStore;
  readonly #onApplied: (result: ApplyResult) => void;
  readonly #stops: (() => void)[];
  /** The records as the page last read holds them. */
  readonly #base = new Map<string, BoardItem>();
  /** Those this person changed since, not written yet. */
  readonly #mine = new Set<string>();
  /** What was last read, and that same page with what it did not change as it was held. */
  #heard: PageSnapshot;
  #page: PageSnapshot;
  /** What the records were last read from: that page, or it with what others drag where they have it. */
  #known: PageSnapshot | null = null;
  #editor: Editor | null = null;
  #isDue = false;
  #isHeld = false;
  #isTyped = false;
  #shown: PageSnapshot | null = null;

  constructor(pages: PageStore, onApplied: (result: ApplyResult) => void = () => {}) {
    this.#pages = pages;
    this.#onApplied = onApplied;
    this.#heard = pages.read();
    this.#page = this.#heard;
    this.#read(this.#page);
    this.#stops = [
      pages.subscribe(() => this.#hear()),
      this.store.listen(({ added, updated, removed }, source) => {
        this.#shown = null;
        if (source === "remote") return;
        for (const ids of [added, updated, removed])
          for (const id of ids.keys()) this.#mine.add(id);
        this.#writeSoon();
      }),
    ];
  }

  /**
   * A follower of the editor's, before the arrows' own. A screen is its agent's file: no hand makes
   * one, nor removes it but with its section. Its height is its content's: a hand gives its width.
   */
  readonly keepScreens: Follower = ({ put, removed }) => {
    const { store } = this;
    const gone = new Set(removed.map(({ id }) => id));
    store.put(
      removed.filter(
        ({ typeName, parentId }) =>
          typeName === "screen" && (parentId === null || !gone.has(parentId)),
      ),
    );
    store.remove(
      put.flatMap(({ id, typeName }) => (typeName === "screen" && !this.#base.has(id) ? id : [])),
    );
    const kept = put.flatMap(({ id, typeName }) => {
      const was = typeName === "screen" ? this.#base.get(id) : undefined;
      const now = store.get(id);
      if (!was || !now || now.h === was.h) return [];
      // Drawn up or down by its top, it stays where it hangs from.
      const byTop = Math.abs(now.y + now.h - was.y - was.h) < 1;
      return [{ ...now, y: byTop ? was.y : now.y, h: was.h }];
    });
    store.put(kept);
  };

  /** The editor made over `store`, whose gestures are waited for. */
  attach(editor: Editor): void {
    this.#editor = editor;
    this.#stops.push(editor.listen(() => this.#writeSoon()));
  }

  close(): void {
    this.write();
    for (const stop of this.#stops) stop();
  }

  /** Whether this person changed it since, not written yet. */
  isMine(id: string): boolean {
    return this.#mine.has(id);
  }

  /** A record as the page has it, without what this person changed since. */
  heldOf(id: string): BoardItem | undefined {
    return this.#base.get(id);
  }

  /** The page as it is drawn: as read, a gesture under way over it. */
  get shown(): PageSnapshot {
    this.#shown ??=
      this.#mine.size === 0
        ? this.#page
        : overlaid(this.#page, this.#mine, (id) => this.store.get(id), this.#base);
    return this.#shown;
  }

  /** Writes what this person did, unless their hand is still at it. */
  write(): void {
    if (this.#mine.size === 0 || this.#isTyped || this.#editor?.busy) return;
    const ids = [...this.#mine];
    const get = (id: string) => this.store.get(id);
    const changes = changesOf(ids, get, this.#base, this.#page);
    this.#mine.clear();
    this.#shown = null;
    // Tells `#hear`, which reads the page as it is after it.
    const result = changes.length > 0 ? this.#pages.apply(changes) : null;
    this.#settle(ids);
    if (result) this.#onApplied(result);
  }

  /** While a key is held down, what it repeats waits, to be one write and one undo. */
  hold(held: boolean): void {
    this.#isHeld = held;
    this.#writeSoon();
  }

  /** While words are typed, each key waits: they are one write and one undo, once the field is left. */
  type(isTyped: boolean): void {
    this.#isTyped = isTyped;
    this.write();
  }

  /** A command, or a gesture's end, may take several transactions: they leave together. */
  #writeSoon(): void {
    if (this.#isDue || this.#isHeld || this.#isTyped || this.#mine.size === 0 || this.#editor?.busy)
      return;
    this.#isDue = true;
    queueMicrotask(() => {
      this.#isDue = false;
      if (!this.#isHeld) this.write();
    });
  }

  #hear(): void {
    const heard = this.#pages.read();
    if (heard === this.#heard) return;
    this.#heard = heard;
    this.#page = keptFrom(this.#page, heard);
    this.#shown = null;
    this.#read(this.#page);
  }

  /**
   * The page as it is seen, what others drag or just let go of drawn where they have it: a press
   * finds it there, not where it is still stored.
   */
  meet(seen: PageSnapshot): void {
    if (this.#mine.size === 0) this.#read(seen);
  }

  /** Brings in what differs from the page read before, and nothing this person changed meanwhile. */
  #read(page: PageSnapshot): void {
    const before = this.#known;
    if (page === before) return;
    this.#known = page;
    const { store } = this;
    const put: BoardItem[] = [];
    const take = (id: string, next: BoardItem | null) => {
      if (!next) return;
      const was = this.#base.get(id);
      const now = store.get(id);
      this.#base.set(id, next);
      if (!was) put.push(next);
      // One this person just removed stays out: `#settle` says what becomes of it.
      else if (now) put.push(withFieldsOf(now, next, changedFields(was, next)));
    };
    // What only lies on a section is read again with it: it may have moved from under, or be locked.
    const changed = new Set<string>();
    for (const [id, node] of before?.nodes ?? [])
      if (node.kind !== "object" && page.nodes.get(id) !== node) changed.add(id);
    const liesOnChanged = (id: string) => {
      let at = this.#base.get(id)?.parentId ?? null;
      while (at !== null && !changed.has(at)) at = this.#base.get(at)?.parentId ?? null;
      return at !== null;
    };
    const again = new Set<string>();
    if (changed.size > 0)
      for (const [id, { kind, parentId }] of page.nodes)
        if (kind === "object" && parentId === null && liesOnChanged(id)) again.add(id);
    for (const [id, node] of page.nodes) {
      if (before?.nodes.get(id) === node && !again.has(id)) continue;
      take(id, recordOf(node, page, this.#base.get(id)));
    }
    for (const [id, screen] of page.screens) {
      if (before?.screens.get(id) !== screen)
        take(id, keeping(screenItemOf(screen), this.#base.get(id)));
    }
    const gone = [...this.#base.keys()].filter(
      (id) => !page.nodes.has(id) && !page.screens.has(id),
    );
    for (const id of gone) this.#base.delete(id);
    store.transact(() => {
      store.remove(gone);
      store.put(put);
    }, "remote");
  }

  /** What was just handed to the page, as the page has it now. */
  #settle(ids: readonly string[]): void {
    const { store } = this;
    store.transact(() => {
      store.remove(ids.filter((id) => !this.#base.has(id)));
      store.put(ids.flatMap((id) => this.#base.get(id) ?? []));
    }, "remote");
  }
}
