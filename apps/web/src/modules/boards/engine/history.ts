import { forgetAtSessionEnd } from "@/lib/session-end";
import { applyChanges } from "./apply";
import type { Hold, NodeDraft, PageChange } from "./changes";
import type { ApplyResult, PageNode, PageSnapshot, PageStore } from "./page-store";

/**
 * Local undo and redo (BRD-21 to BRD-28): each batch this tab writes by hand
 * is kept as what undoes it, one stack a page, in memory only. An undo is judged object by object on
 * the freshest page the tab knows: what another changed since is left as it is, the rest undone in
 * one batch, through the same door as a gesture.
 */

/** The fields of an object a gesture wrote, as the wire would store them (`wireFacet`). */
export type Facet = Readonly<Record<string, unknown>>;

/** How a change's fields read in the wire's form; null for one the wire never carries. */
export type FacetOf = (change: PageChange, snapshot: PageSnapshot) => Facet | null;

/** One object a batch touched, kept as what puts it back. */
export interface Step {
  /** The node's or the screen's. */
  id: string;
  /** What the batch did to it: the fields compared are those these write, never others. */
  ops: readonly PageChange["type"][];
  /** The object as the batch left it, those fields alone; `absent` once removed, its id free. */
  expect: Facet | "absent";
  /** A container the batch made: what it held then. One holding anything else is another's since. */
  holds?: readonly string[];
  /** A change of container: the one it goes back to, which must still be on the page. */
  returnsTo?: string | null;
  /** What puts it back as it was before the batch. */
  inverse: readonly PageChange[];
  /** How a sentence names it, should it be left as it is. */
  label: Label;
}

/** One batch this tab wrote, kept as what undoes it. */
export interface Entry {
  id: string;
  steps: readonly Step[];
  /** The images it removed, which the toast says (BRD-28). */
  images: number;
  /** The objects it removed, by id: one back on the page another way ends its toast. */
  removed: readonly string[];
}

/** The gestures a page keeps (BRD-25): the oldest is dropped at the next. */
export const HISTORY_BOUND = 100;
/** How long an undo waits for a page read in flight before it judges on what it has. */
export const READ_WAIT_MS = 2000;
/** How long the server's answer to an undo is read for what it passed over. */
export const ANSWER_WATCH_MS = 15_000;

/** What a step names in a sentence: its name, or its kind when it has none. */
export interface Label {
  name: string;
  kind: "screen" | "zone" | "section" | "note" | "shape" | "arrow" | "image";
}

/** A step left as it was: what it touched, and whether that is gone from the page. */
export interface Skip {
  label: Label;
  gone: boolean;
}

/** One toast for a press: the steps it left, or an image past its day. */
export type Said = { kind: "skipped"; skips: readonly Skip[] } | { kind: "imageGone" };

export interface Outcome {
  kept: number;
  skipped: number;
}

/** A change's own fields, for a page with no wire behind it (the tests' and the bench's). */
export function rawFacet(change: PageChange): Facet {
  if (change.type === "node.create") {
    const { id: _id, kind: _kind, ...fields } = change.node;
    return fields;
  }
  const { type: _type, id: _id, ...fields } = change as PageChange & { id: string };
  if (change.type === "screen.resize") {
    const { h: _h, ...placed } = fields as Record<string, unknown>;
    return placed;
  }
  return fields;
}

const draftOf = ({ depth: _depth, color, ...node }: PageNode): NodeDraft => ({
  ...node,
  color: color ?? null,
});

/** A thing's groups, lock and layer, `null` for one it has not. */
const holdOf = ({ group = null, locked = null, layer = null }: Hold) => ({ group, locked, layer });
const HOLD_FIELDS = ["group", "locked", "layer"] as const;

/** A change naming the object as it stands in `snapshot`, for one kind of change. */
function standing(op: PageChange["type"], id: string, snapshot: PageSnapshot): PageChange | null {
  const node = snapshot.nodes.get(id);
  const screen = snapshot.screens.get(id);
  switch (op) {
    case "node.create":
    case "node.restore":
      return node ? { type: "node.create", node: draftOf(node) } : null;
    case "node.move":
      return node ? { type: op, id, x: node.x, y: node.y } : null;
    case "node.resize":
      return node ? { type: op, id, x: node.x, y: node.y, w: node.w, h: node.h } : null;
    case "node.rename":
      return node ? { type: op, id, name: node.name } : null;
    case "node.recolor":
      return node ? { type: op, id, color: node.color ?? null } : null;
    case "node.redraw":
      return node?.object ? { type: op, id, object: node.object } : null;
    case "node.reparent":
      return node ? { type: op, id, parentId: node.parentId } : null;
    case "node.hold":
      return node ? { type: op, id, ...holdOf(node) } : null;
    case "screen.move":
      return screen ? { type: op, id, x: screen.x, y: screen.y } : null;
    case "screen.resize":
      return screen ? { type: op, id, x: screen.x, y: screen.y, w: screen.w, h: screen.h } : null;
    case "screen.reparent":
      return screen ? { type: op, id, parentId: screen.parentId } : null;
    case "screen.hold":
      return screen ? { type: op, id, ...holdOf(screen) } : null;
    case "node.remove":
      return null;
  }
}

/** The fields `ops` write of the object as it stands, in the wire's form. */
function facetNow(
  ops: readonly PageChange["type"][],
  id: string,
  snapshot: PageSnapshot,
  facetOf: FacetOf,
): Facet | null {
  const out: Record<string, unknown> = {};
  for (const op of ops) {
    const change = standing(op, id, snapshot);
    if (!change) return null;
    Object.assign(out, facetOf(change, snapshot) ?? rawFacet(change));
  }
  return out;
}

const idOf = (change: PageChange): string =>
  change.type === "node.create" ? change.node.id : change.id;

const OBJECT_KINDS: Record<NonNullable<PageNode["object"]>["kind"], Label["kind"]> = {
  arrow: "arrow",
  note: "note",
  shape: "shape",
  // A line drawn freehand is named as a shape is: it has no name of its own either.
  draw: "shape",
  image: "image",
};

/** How a sentence names an object: its name, its kind when it has none (an object never has one). */
export function labelOf(snapshot: PageSnapshot, id: string): Label {
  const node = snapshot.nodes.get(id);
  if (node)
    return node.kind === "object"
      ? { name: "", kind: OBJECT_KINDS[node.object?.kind ?? "shape"] }
      : { name: node.name.trim(), kind: node.kind };
  return { name: snapshot.screens.get(id)?.name.trim() ?? "", kind: "screen" };
}

/** What a container holds directly: its sections and objects, its screens. */
function heldBy(snapshot: PageSnapshot, id: string): string[] {
  const held: string[] = [];
  for (const node of snapshot.nodes.values()) if (node.parentId === id) held.push(node.id);
  for (const screen of snapshot.screens.values()) if (screen.parentId === id) held.push(screen.id);
  return held;
}

/**
 * A node and every node it holds, at any depth, and their screens, as `snapshot` holds them; but what
 * was removed `apart` from it, and what that held.
 */
function subtreeOf(snapshot: PageSnapshot, id: string, apart: ReadonlySet<string>) {
  const ids = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const node of snapshot.nodes.values())
      if (node.parentId && ids.has(node.parentId) && !ids.has(node.id) && !apart.has(node.id)) {
        ids.add(node.id);
        grew = true;
      }
  }
  return {
    nodes: [...snapshot.nodes.values()].filter((node) => ids.has(node.id)),
    screens: [...snapshot.screens.values()].filter(
      (screen) => screen.parentId !== null && ids.has(screen.parentId),
    ),
  };
}

const without = <T extends object>(facet: T, fields: readonly string[]): Partial<T> =>
  Object.fromEntries(Object.entries(facet).filter(([key]) => !fields.includes(key))) as Partial<T>;

/**
 * The entry that undoes a batch, read from the page before it and after it: one step per object it
 * touched, in the batch's order. The same function reads a gesture and an undo's own batch, whose
 * entry is the redo: undo and redo cannot drift apart. Null when nothing is left to undo.
 */
export function entryOf(
  id: string,
  before: PageSnapshot,
  applied: readonly PageChange[],
  after: PageSnapshot,
  facetOf: FacetOf = (change) => rawFacet(change),
): Entry | null {
  const order: string[] = [];
  const opsOf = new Map<string, Set<PageChange["type"]>>();
  /** What a hold said of each thing: the fields it left out are another's, never compared. */
  const heldOf = new Map<string, Set<string>>();
  for (const change of applied) {
    const at = idOf(change);
    let ops = opsOf.get(at);
    if (!ops) {
      ops = new Set();
      opsOf.set(at, ops);
      order.push(at);
    }
    ops.add(change.type);
    if (change.type === "node.hold" || change.type === "screen.hold")
      heldOf.set(at, new Set([...(heldOf.get(at) ?? []), ...Object.keys(change)]));
  }
  const removed = new Set(order.filter((at) => before.nodes.has(at) && !after.nodes.has(at)));
  // Removed before what held them, they are not in its archive: each comes back by itself.
  const apart = new Set(order.filter((at) => opsOf.get(at)?.has("node.remove")));
  const steps: Step[] = [];
  let images = 0;
  const objects: string[] = [];
  for (const at of order) {
    const ops = opsOf.get(at) ?? new Set();
    const was = before.nodes.get(at);
    const now = after.nodes.get(at);
    if (was && !now) {
      // Archived with a container the same batch removed: it comes back with that one's restore.
      let holder = was.parentId && !apart.has(at) ? before.nodes.get(was.parentId) : undefined;
      while (holder && !removed.has(holder.id))
        holder = holder.parentId ? before.nodes.get(holder.parentId) : undefined;
      if (holder) continue;
      if (was.kind === "object") {
        objects.push(at);
        if (was.object?.kind === "image") images++;
        steps.push({
          id: at,
          label: labelOf(before, at),
          ops: ["node.remove"],
          expect: "absent",
          inverse: [{ type: "node.create", node: draftOf(was) }],
        });
      } else {
        const { nodes, screens } = subtreeOf(before, at, apart);
        steps.push({
          id: at,
          label: labelOf(before, at),
          ops: ["node.remove"],
          expect: "absent",
          inverse: [{ type: "node.restore", id: at, nodes, screens }],
        });
      }
      continue;
    }
    if (!was && now) {
      // Drawn around things, a container gives them back to its parent as it goes; one restored
      // goes back to the archives with what it holds, as its deletion took it.
      const drawn = ops.has("node.create") && now.kind !== "object";
      const expect = facetNow(["node.create"], at, after, facetOf);
      if (!expect) continue;
      steps.push({
        id: at,
        label: labelOf(after, at),
        ops: ["node.create"],
        expect,
        ...(now.kind === "object" ? {} : { holds: heldBy(after, at) }),
        inverse: [{ type: "node.remove", id: at, ...(drawn ? { release: true as const } : {}) }],
      });
      continue;
    }
    // An op that left its fields as they were is no gesture: neither compared nor written back. A
    // move's commit carries a redraw of the drawing the object already holds; kept, its undo would
    // compare and write the whole drawing, and lose another's text.
    const kept = [...ops].filter(
      (op) =>
        op !== "node.create" &&
        op !== "node.remove" &&
        !same(facetNow([op], at, before, facetOf), facetNow([op], at, after, facetOf)),
    );
    for (const op of [...ops]) if (!kept.includes(op)) ops.delete(op);
    const unsaid = HOLD_FIELDS.filter((field) => !heldOf.get(at)?.has(field));
    if (was && now) {
      const inverse: PageChange[] = [];
      if (ops.has("node.resize"))
        inverse.push({ type: "node.resize", id: at, x: was.x, y: was.y, w: was.w, h: was.h });
      else if (ops.has("node.move") || ops.has("node.reparent"))
        inverse.push({ type: "node.move", id: at, x: was.x, y: was.y });
      if (ops.has("node.reparent"))
        inverse.push({ type: "node.reparent", id: at, parentId: was.parentId });
      if (ops.has("node.rename")) inverse.push({ type: "node.rename", id: at, name: was.name });
      if (ops.has("node.recolor"))
        inverse.push({ type: "node.recolor", id: at, color: was.color ?? null });
      if (ops.has("node.redraw") && was.object)
        inverse.push({ type: "node.redraw", id: at, object: was.object });
      if (ops.has("node.hold"))
        inverse.push({ type: "node.hold", id: at, ...without(holdOf(was), unsaid) });
      const expect = facetNow(kept, at, after, facetOf);
      if (!expect || inverse.length === 0) continue;
      steps.push({
        id: at,
        label: labelOf(after, at),
        ops: kept,
        expect: without(expect, unsaid),
        ...(ops.has("node.reparent") ? { returnsTo: was.parentId } : {}),
        inverse,
      });
      continue;
    }
    const wasScreen = before.screens.get(at);
    const nowScreen = after.screens.get(at);
    if (!wasScreen || !nowScreen) continue;
    const inverse: PageChange[] = [];
    // Its height is its drawing's: sent as it was, never compared.
    if (ops.has("screen.resize"))
      inverse.push({
        type: "screen.resize",
        id: at,
        x: wasScreen.x,
        y: wasScreen.y,
        w: wasScreen.w,
        h: wasScreen.h,
      });
    else if (ops.has("screen.move") || ops.has("screen.reparent"))
      inverse.push({ type: "screen.move", id: at, x: wasScreen.x, y: wasScreen.y });
    if (ops.has("screen.reparent"))
      inverse.push({ type: "screen.reparent", id: at, parentId: wasScreen.parentId });
    if (ops.has("screen.hold"))
      inverse.push({ type: "screen.hold", id: at, ...without(holdOf(wasScreen), unsaid) });
    const expect = facetNow(kept, at, after, facetOf);
    if (!expect || inverse.length === 0) continue;
    steps.push({
      id: at,
      label: labelOf(after, at),
      ops: kept,
      expect: without(expect, unsaid),
      ...(ops.has("screen.reparent") ? { returnsTo: wasScreen.parentId } : {}),
      inverse,
    });
  }
  if (steps.length === 0) return null;
  return { id, steps, images, removed: objects };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether a step's object is still as this tab's batch left it in `state`: not held in another's
 * drag (`busy`), the fields the batch wrote unchanged, a container it made holding nothing new, the
 * container it goes back to still on the page. Fields the batch did not write are never compared.
 */
export function stillMine(
  step: Step,
  state: PageSnapshot,
  facetOf: FacetOf = (change) => rawFacet(change),
  busy?: ReadonlySet<string>,
  /** Containers a kept step of the same entry restores: on the page once it is applied. */
  coming?: ReadonlySet<string>,
): boolean {
  if (busy?.has(step.id)) return false;
  const present = state.nodes.has(step.id) || state.screens.has(step.id);
  if (step.expect === "absent") return !present;
  if (!present) return false;
  const now = facetNow(step.ops, step.id, state, facetOf);
  if (!now) return false;
  for (const [key, value] of Object.entries(step.expect)) if (!same(value, now[key])) return false;
  if (step.holds) {
    const mine = new Set(step.holds);
    if (heldBy(state, step.id).some((held) => !mine.has(held))) return false;
  }
  if (step.returnsTo && !state.nodes.has(step.returnsTo) && !coming?.has(step.returnsTo))
    return false;
  return true;
}

/**
 * The two stacks of one page, for the tab's life. It also hears what the tab knows of the page
 * beyond its store (a read held back, a read in flight) and what the server answered an undo.
 */
export class History {
  readonly pageId: string;
  readonly facetOf: FacetOf;
  /** A removal's toast can end: its entry left the stack, its page was left, its image came back. */
  onEnded: ((entryId: string) => void) | null = null;
  /** A sentence to say near the bar. */
  onSaid: ((said: Said) => void) | null = null;
  /**
   * Sends what this tab drew of the page and answers once it is written, `false` when it could not
   * be: what goes to another page (BRD-72) leaves behind it. The last canvas to show the page gives it.
   */
  flush: (() => Promise<boolean>) | null = null;
  #undo: Entry[] = [];
  #redo: Entry[] = [];
  readonly #listeners = new Set<() => void>();
  #count = 0;
  /** Raised by every gesture by hand: an undo pressed before it is cancelled. */
  #generation = 0;
  /** Raised when the page is left: an undo pressed before it is dropped. */
  #visit = 0;
  /** The removals whose toast is up, by entry. */
  readonly #toasts = new Set<string>();
  /** The newest read the store holds back while a batch of mine waits. */
  #heard: PageSnapshot | null = null;
  /** My batches applied and not yet answered: replayed onto a read held back. */
  #unsettled: (readonly PageChange[])[] = [];
  #fetching = false;
  #waiters: (() => void)[] = [];
  /** What an undo just sent, by id, until the server's answer is read. */
  readonly #awaiting = new Map<
    string,
    { kind: "image" | "restore" | "other"; until: number; label: Label }
  >();
  /** Restores the server answered `gone`: said only if the next read lacks them. */
  readonly #doubtful = new Map<string, Label>();
  #queue: Promise<unknown> = Promise.resolve();

  readonly #readWaitMs: number;

  constructor(
    pageId: string,
    facetOf: FacetOf = (change) => rawFacet(change),
    readWaitMs = READ_WAIT_MS,
  ) {
    this.pageId = pageId;
    this.facetOf = facetOf;
    this.#readWaitMs = readWaitMs;
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  get generation(): number {
    return this.#generation;
  }

  get visit(): number {
    return this.#visit;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** The entry the next undo takes. */
  top(): Entry | undefined {
    return this.#undo.at(-1);
  }

  nextId(): string {
    this.#count++;
    return `${this.pageId}:${this.#count}`;
  }

  /** A gesture by hand: on the undo stack, redo emptied, an undo still waiting cancelled. */
  record(entry: Entry): void {
    this.#generation++;
    this.#redo = [];
    if (entry.images > 0) this.#toasts.add(entry.id);
    this.#push(entry);
  }

  /** An undo's or a redo's own batch, recorded as what takes it back. */
  recordBack(entry: Entry, to: "undo" | "redo"): void {
    if (to === "redo") {
      this.#redo.push(entry);
      this.#notify();
    } else this.#push(entry);
  }

  #push(entry: Entry): void {
    this.#undo.push(entry);
    while (this.#undo.length > HISTORY_BOUND) {
      const dropped = this.#undo.shift();
      if (dropped) this.#end(dropped.id);
    }
    this.#notify();
  }

  /** The entry an undo applies: the newest, or the one named (a toast's), off the stack. */
  take(entryId?: string): Entry | undefined {
    const at =
      entryId === undefined ? this.#undo.length - 1 : this.#undo.findIndex((e) => e.id === entryId);
    if (at < 0) return undefined;
    const [entry] = this.#undo.splice(at, 1);
    if (entry) this.#end(entry.id);
    this.#notify();
    return entry;
  }

  takeRedo(): Entry | undefined {
    const entry = this.#redo.pop();
    this.#notify();
    return entry;
  }

  /** Changes this tab applied, unanswered yet. */
  applied(changes: readonly PageChange[]): void {
    this.#unsettled.push(changes);
  }

  /** Every read the page answers, even one the store holds back while a batch of mine waits. */
  heard(read: PageSnapshot): void {
    this.#heard = read;
  }

  /** Nothing of mine waits: the store draws the page as read, and is the freshest again. */
  settle(): void {
    this.#unsettled = [];
    this.#heard = null;
  }

  /** A read of the page is in flight (the room said it changed): an undo waits for it. */
  fetching(inFlight: boolean): void {
    this.#fetching = inFlight;
    if (inFlight) return;
    for (const wake of this.#waiters.splice(0)) wake();
  }

  /** Once no read is in flight, or `READ_WAIT_MS` passed. */
  ready(): Promise<void> {
    if (!this.#fetching) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.#readWaitMs);
      this.#waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /** The freshest page the tab knows: a read held back, my unanswered changes replayed onto it. */
  freshest(store: PageStore): PageSnapshot {
    if (!this.#heard || this.#unsettled.length === 0) return store.read();
    return this.#unsettled.reduce(
      (page, changes) => applyChanges(page, changes).snapshot,
      this.#heard,
    );
  }

  /** One after the other, in the order pressed. */
  queue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /** What an undo sent, read in the server's answer (`answered`). */
  sent(changes: readonly PageChange[], labels: ReadonlyMap<string, Label>): void {
    const until = Date.now() + ANSWER_WATCH_MS;
    for (const change of changes) {
      const kind =
        change.type === "node.restore"
          ? "restore"
          : change.type === "node.create" && change.node.object?.kind === "image"
            ? "image"
            : "other";
      const id = idOf(change);
      this.#awaiting.set(id, { kind, until, label: labels.get(id) ?? { name: "", kind: "shape" } });
    }
  }

  /**
   * Whether `id` is a step of an undo whose answer is awaited: its skips, but `changed`, are the
   * undo's own sentence's, never the set-aside sentence's (one skip, one sentence).
   */
  undoes(id: string): boolean {
    const sent = this.#awaiting.get(id);
    return sent !== undefined && sent.until >= Date.now();
  }

  /**
   * What the server passed over in a batch: of an undo's, one sentence. An image past its day says
   * so; a restore answered `gone` is said only if the next read lacks it (a batch sent again finds
   * no entry while the zone is back); past the bounds, the editor says it as an upload's.
   */
  answered(skipped: readonly { id: string; reason: string }[]): void {
    const now = Date.now();
    let image = false;
    const skips: Skip[] = [];
    for (const { id, reason } of skipped) {
      const sent = this.#awaiting.get(id);
      if (!sent || sent.until < now) continue;
      this.#awaiting.delete(id);
      // `bounds` is said as an upload's; `changed` by the set-aside sentence: one press, one sentence.
      if (reason === "bounds" || reason === "changed") continue;
      if (sent.kind === "image" && reason === "gone") image = true;
      else if (sent.kind === "restore" && reason === "gone") this.#doubtful.set(id, sent.label);
      else skips.push({ label: sent.label, gone: reason === "gone" });
    }
    if (image) this.say({ kind: "imageGone" });
    else if (skips.length > 0) this.say({ kind: "skipped", skips });
  }

  say(said: Said): void {
    this.onSaid?.(said);
  }

  /** The page as it now stands: a removal whose object is back another way ends its toast. */
  seen(snapshot: PageSnapshot): void {
    for (const entryId of this.#toasts) {
      const entry = this.#undo.find((e) => e.id === entryId);
      if (entry?.removed.some((id) => snapshot.nodes.has(id))) this.#end(entryId);
    }
    if (this.#doubtful.size === 0) return;
    const lost = [...this.#doubtful]
      .filter(([id]) => !snapshot.nodes.has(id))
      .map(([, label]) => ({ label, gone: true }));
    this.#doubtful.clear();
    if (lost.length > 0) this.say({ kind: "skipped", skips: lost });
  }

  /** The page left, or the tab read-only: every toast ends, an undo waiting is dropped, steps kept. */
  leave(): void {
    this.#visit++;
    for (const entryId of [...this.#toasts]) this.#end(entryId);
  }

  /** Everything forgotten: a sign-out, another board. */
  clear(): void {
    this.leave();
    this.#generation++;
    this.#undo = [];
    this.#redo = [];
    this.settle();
    this.#notify();
  }

  #end(entryId: string): void {
    if (this.#toasts.delete(entryId)) this.onEnded?.(entryId);
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

/**
 * The page's store as this tab writes it: every batch through `apply` is a gesture by hand,
 * recorded on the page's history. It is the one door of the tab's writes (the engine's commit, an
 * image placed); what others write reaches the store by a read, never here (BRD-24).
 */
export class RecordingStore implements PageStore {
  readonly inner: PageStore;
  readonly history: History;

  constructor(inner: PageStore, history: History) {
    this.inner = inner;
    this.history = history;
    inner.subscribe(() => history.seen(inner.read()));
  }

  read = (): PageSnapshot => this.inner.read();

  subscribe = (listener: () => void): (() => void) => this.inner.subscribe(listener);

  apply = (changes: readonly PageChange[]): ApplyResult => {
    const before = this.inner.read();
    const result = this.inner.apply(changes);
    if (result.applied.length === 0) return result;
    this.history.applied(result.applied);
    const entry = entryOf(
      this.history.nextId(),
      before,
      result.applied,
      result.snapshot,
      this.history.facetOf,
    );
    if (entry) this.history.record(entry);
    return result;
  };

  /** The newest gesture undone, or the one named (a toast's), once the presses before it are done. */
  undo(entryId?: string, busy?: () => ReadonlySet<string>): Promise<Outcome> {
    return this.#step("undo", entryId, busy);
  }

  redo(busy?: () => ReadonlySet<string>): Promise<Outcome> {
    return this.#step("redo", undefined, busy);
  }

  #step(
    kind: "undo" | "redo",
    entryId: string | undefined,
    busy: (() => ReadonlySet<string>) | undefined,
  ): Promise<Outcome> {
    const history = this.history;
    const generation = history.generation;
    const visit = history.visit;
    return history.queue(async () => {
      await history.ready();
      // A gesture since the press is newer than it; a page left takes its presses with it.
      if (history.generation !== generation || history.visit !== visit)
        return { kept: 0, skipped: 0 };
      const entry = kind === "undo" ? history.take(entryId) : history.takeRedo();
      if (!entry) return { kept: 0, skipped: 0 };
      const state = history.freshest(this.inner);
      const held = busy?.();
      // What the entry's own restores bring back first (a redo of a drawn container's undo): a step
      // going back into it judges it present.
      const coming = new Set(
        entry.steps
          .filter((step) => stillMine(step, state, history.facetOf, held))
          .flatMap((step) => step.inverse)
          .flatMap((change) =>
            change.type === "node.restore" ? change.nodes.map((n) => n.id) : [],
          ),
      );
      const kept = entry.steps.filter((step) =>
        stillMine(step, state, history.facetOf, held, coming),
      );
      // Never « by another »: the tab may not know who changed it (its own reflow, an agent).
      const gone = (id: string) => !state.nodes.has(id) && !state.screens.has(id);
      const skips: Skip[] = entry.steps
        .filter((step) => !kept.includes(step))
        .map((step) => ({ label: step.label, gone: step.expect !== "absent" && gone(step.id) }));
      if (kept.length > 0) {
        // Backwards, as a stack: a container restored before what goes back into it.
        const inverse = [...kept].reverse().flatMap((step) => step.inverse);
        const labels = new Map(kept.map((step) => [step.id, step.label]));
        const before = this.inner.read();
        const result = this.inner.apply(inverse);
        // A change the page refuses now (a section a level too deep since): left, said with the rest.
        for (const refused of result.skipped) {
          const label = labels.get(idOf(refused.change));
          if (label && !skips.some((skip) => skip.label === label))
            skips.push({ label, gone: refused.reason === "NOT_FOUND" });
        }
        if (result.applied.length > 0) {
          history.applied(result.applied);
          history.sent(result.applied, labels);
          const back = entryOf(
            history.nextId(),
            before,
            result.applied,
            result.snapshot,
            history.facetOf,
          );
          if (back) history.recordBack(back, kind === "undo" ? "redo" : "undo");
        }
      }
      if (skips.length > 0) history.say({ kind: "skipped", skips });
      return { kept: kept.length, skipped: skips.length };
    });
  }
}

let openBoard: string | null = null;
const histories = new Map<string, History>();

/**
 * The history of a page of the open board, kept across its surface's remounts (each page change
 * mounts it again): emptied when another board opens, and by `clearHistories`.
 */
export function historyOf(boardId: string, pageId: string, facetOf?: FacetOf): History {
  if (openBoard !== boardId) {
    clearHistories();
    openBoard = boardId;
  }
  let history = histories.get(pageId);
  if (!history) {
    history = new History(pageId, facetOf);
    histories.set(pageId, history);
  }
  return history;
}

/** At sign-out and at an account switch (`clearClientState`): no step outlives its person. */
export function clearHistories(): void {
  for (const history of histories.values()) history.clear();
  histories.clear();
  openBoard = null;
}

forgetAtSessionEnd(clearHistories);
