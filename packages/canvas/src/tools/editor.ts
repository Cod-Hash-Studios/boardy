import type { Bounds, Point } from "../geometry/bounds";
import { angleOf, type BoardItem, isLine } from "../model/board-item";
import { History } from "../model/history";
import type { RecordStore } from "../model/record-store";
import { type Camera, toBoard } from "../render/camera";
import type { Interaction, SelectionBox } from "../render/interaction";
import { Board } from "./board";
import { Constraints } from "./constraints";
import { type Flight, flightTo } from "./flight";
import { HandTool } from "./hand-tool";
import { type Outline, radians } from "./outline";
import type {
  Binding,
  Constraint,
  Cursor,
  Follower,
  Gesture,
  Held,
  KeyInput,
  Modifiers,
  Pointer,
  PointerInput,
  Press,
  Shown,
  Tool,
  WheelInput,
  Written,
} from "./tool";
import { WheelRun } from "./wheel-run";

/** Under this, in CSS pixels, a hand that trembles has not dragged. */
const SLOP = 4;
/** Two presses this close in time make a double one. */
const DOUBLE = 400;
/** Within this of the view's edge, a drag scrolls the board, up to `EDGE_SPEED` pixels a millisecond. */
const EDGE = 24;
const EDGE_SPEED = 1.2;
/** A frame longer than this is one the tab slept through. */
const LONGEST_FRAME = 64;
/** How far a wheel moves the board for its own distance: at one for one, it felt far too slow. */
const WHEEL_MOVES = 1.8;
/** What two fingers spread by to double the zoom; one event goes ten times at most. */
const PINCH_DOUBLES = 45;
/** What a wheel turns by to zoom by e, and the most one event counts for: a notch is a quarter step. */
const WHEEL_GROWS = 180;
const NOTCH = 45;

/** No further than `most` from zero, either way. */
const within = (most: number, value: number) => Math.min(most, Math.max(-most, value));

/** What a person has selected: items, and the group they entered to reach them. */
export interface Selection {
  readonly ids: ReadonlySet<string>;
  readonly entered: string | null;
}
const NOTHING: Selection = { ids: new Set(), entered: null };

export interface EditorParts {
  readonly store: RecordStore<BoardItem>;
  /** The first is in hand at the start, and once a drawing is done. */
  readonly tools: readonly [Tool, ...Tool[]];
  /** Asked in order, each given what the one before made of the gesture. */
  readonly constraints?: readonly Constraint[];
  readonly followers?: readonly Follower[];
  readonly bindings?: readonly Binding[];
  /** Asked in order, before the item's own box or points. */
  readonly outlines?: readonly Outline[];
  readonly newId: () => string;
  /**
   * A double press on an item with no more to enter, or Enter: its words, or its page. `byName`, it
   * is its name that was pressed.
   */
  readonly onOpen?: (item: BoardItem, byName: boolean) => void;
}

/** What the pointer is at. `before` is the selection a cancelled gesture gives back. */
type Phase =
  | { readonly at: "rest" }
  | {
      readonly at: "pressed";
      readonly press: Press;
      readonly start: Pointer;
      readonly before: Selection;
    }
  | { readonly at: "dragging"; readonly gesture: Gesture; readonly before: Selection };
const REST: Phase = { at: "rest" };

/**
 * The editor's hands: it takes the pointer, the keys and the wheel, and answers changes of the
 * store, what to draw over the board (`interaction`), a `cursor` and a `camera`. The tool in hand
 * says what each press is for; the editor holds what all share.
 */
export class Editor {
  readonly store: RecordStore<BoardItem>;
  readonly history: History<BoardItem>;
  readonly board: Board;
  readonly newId: () => string;
  readonly #parts: EditorParts;
  /** The one among the tools, or one kept for the space bar and the wheel's button. */
  readonly #hand: HandTool;
  readonly #wheel = new WheelRun();
  /** The way it goes to another view, and when its first frame was; `null` at rest. */
  #flight: (Flight & { since: number | null }) | null = null;
  readonly #listeners = new Set<() => void>();
  readonly #stop: () => void;
  #tool: Tool;
  #phase: Phase = REST;
  #selection = NOTHING;
  #camera: Camera = { x: 0, y: 0, zoom: 1 };
  #size = { width: 0, height: 0 };
  #cursor: Cursor;
  #shown: Shown = {};
  #constraints: Constraints | null = null;
  #interaction: Interaction | null = null;
  /** The pointer where it was last, which a key, a wheel or a scroll plays again. */
  #last: PointerInput | null = null;
  #pressed: { readonly view: Point; readonly time: number; readonly clicks: number } | null = null;
  #button = 0;
  #spaced = false;
  #ticked: number | null = null;

  constructor(parts: EditorParts) {
    this.#parts = parts;
    this.store = parts.store;
    this.newId = parts.newId;
    this.history = new History(parts.store);
    this.board = new Board(parts.store, parts.outlines);
    this.#hand = parts.tools.find((tool) => tool instanceof HandTool) ?? new HandTool();
    this.#tool = parts.tools[0];
    this.#cursor = this.#tool.cursor;
    this.#stop = parts.store.listen(({ updated, removed }) => {
      const { ids, entered } = this.#selection;
      const left = [...ids].filter((id) => !removed.has(id));
      if (left.length < ids.size) this.select(left, entered);
      else if (left.some((id) => updated.has(id))) this.#changed();
      // What a still pointer is on may have moved from under it, or be gone.
      if (this.#shown.hovered && !this.busy && (updated.size > 0 || removed.size > 0))
        this.#again();
    });
  }

  close(): void {
    this.cancel();
    this.#stop();
    this.board.close();
    this.history.close();
  }

  /** Called whenever what this answers changed. Returns how to stop. */
  listen(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // What it answers.

  /** The id of the tool in hand. */
  get tool(): string {
    return this.#tool.id;
  }

  get selection(): Selection {
    return this.#selection;
  }

  get camera(): Camera {
    return this.#camera;
  }

  /** The view's, in CSS pixels. */
  get size(): { readonly width: number; readonly height: number } {
    return this.#size;
  }

  get cursor(): Cursor {
    return this.#cursor;
  }

  /** Whether a press or a drag is under way. */
  get busy(): boolean {
    return this.#phase.at !== "rest";
  }

  /** What the renderer draws over the board; the same object until something changes. */
  get interaction(): Interaction {
    if (this.#interaction) return this.#interaction;
    const { hovered, marquee, box, bare } = this.#shown;
    const items = bare ? [] : this.selected();
    this.#interaction = {
      hovered: this.#constraints?.target ?? hovered ?? null,
      selected: items.map((item) => this.board.geometry(item)),
      selection: box === undefined ? this.#boxOf(items) : box,
      marquee: marquee ?? null,
      guides: this.#constraints?.guides ?? [],
    };
    return this.#interaction;
  }

  /** The selected items. */
  selected(): BoardItem[] {
    return this.board.items(this.#selection.ids);
  }

  // What the app tells it.

  setSize(size: { readonly width: number; readonly height: number }): void {
    this.#size = size;
  }

  /** These are drawn otherwise with no change of their own: an arrow, by what it is on or its words. */
  refresh(ids: ReadonlySet<string>): void {
    if (ids.size === 0) return;
    this.board.forget(ids);
    if ([...this.#selection.ids].some((id) => ids.has(id))) this.#changed();
  }

  /** Looks from elsewhere: a fit, a person followed, a tool that pans. */
  look(camera: Camera): void {
    this.#wheel.stop();
    this.#flight = null;
    this.#goTo(camera);
  }

  /**
   * Goes to another view as one would walk there (`flightTo()`), a frame at each `tick()`. A press, a
   * wheel or a look stops it where it is.
   */
  fly(camera: Camera): void {
    this.#hand.stop();
    this.#wheel.stop();
    this.#flight = { ...flightTo(this.#camera, camera, this.#size), since: null };
    this.#changed();
  }

  get isFlying(): boolean {
    return this.#flight !== null;
  }

  stopFlight(): void {
    this.#flight = null;
  }

  #goTo(camera: Camera): void {
    this.#camera = camera;
    this.#changed();
  }

  press(input: PointerInput): void {
    if (this.busy) return;
    this.#hand.stop();
    this.#wheel.stop();
    this.#flight = null;
    const near = this.#pressed && distance(this.#pressed.view, input.view) <= SLOP;
    const quick = this.#pressed && input.time - this.#pressed.time <= DOUBLE;
    const clicks = near && quick ? (this.#pressed?.clicks ?? 0) + 1 : 1;
    this.#pressed = { view: input.view, time: input.time, clicks };
    this.#last = input;
    this.#button = input.button ?? 0;
    this.history.mark();
    const before = this.#selection;
    const start = this.#pointer(input);
    const tool = this.#spaced || input.button === 1 ? this.#hand : this.#tool;
    const press = tool.press(start, this);
    if (press) this.#phase = { at: "pressed", press, start, before };
  }

  move(input: PointerInput): void {
    this.#last = input;
    const pointer = this.#pointer(input);
    if (this.#phase.at === "pressed") {
      const { press, start, before } = this.#phase;
      if (distance(start.view, input.view) < SLOP) return;
      this.show({});
      this.#phase = { at: "dragging", gesture: press.drag?.(start) ?? { move() {} }, before };
    }
    if (this.#phase.at === "dragging") this.#phase.gesture.move(pointer);
    else if (!this.#spaced) this.#hover(pointer);
  }

  release(input: PointerInput): void {
    if (this.busy) this.move({ ...input, button: this.#button });
    const phase = this.#phase;
    if (phase.at === "rest" || (input.button ?? 0) !== this.#button) return;
    const pointer = this.#pointer(input);
    if (phase.at === "dragging") this.#constraints?.drop(pointer);
    // Over before the tool ends it, which may then take another tool in hand.
    this.#phase = REST;
    if (phase.at === "pressed") phase.press.click?.(pointer);
    else phase.gesture.end?.(pointer);
    this.#rest();
  }

  /** Escape, or a pointer the system took away: the gesture never was. */
  cancel(): void {
    const phase = this.#phase;
    if (phase.at === "rest") return;
    this.history.cancel();
    if (phase.at === "dragging") phase.gesture.cancel?.();
    this.select(phase.before.ids, phase.before.entered);
    this.#rest();
  }

  /** The pointer left the board: nothing is under it. */
  leave(): void {
    if (this.busy) return;
    this.#last = null;
    this.show({});
  }

  /** Answers whether the key was for the board: the app then keeps it from the page. */
  key(input: KeyInput): boolean {
    if (this.busy) {
      if (input.key === "Escape") this.cancel();
      else this.#replay(input);
      return true;
    }
    if (input.key === " ") {
      this.#spaced = true;
      this.point(this.#hand.cursor);
      return true;
    }
    if (this.#replay(input)) return false;
    if (this.#tool.key?.(input, this) || this.#enter(input)) return true;
    const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
    const { alt, command, shift } = input;
    if (command && !alt && key === "z") {
      if (shift) this.redo();
      else this.undo();
      return true;
    }
    const bound = this.#parts.bindings?.find(
      (one) =>
        (one.key === key || one.key === input.code) &&
        (one.shift ?? false) === shift &&
        (one.alt ?? false) === alt &&
        (one.command ?? false) === command,
    );
    if (bound) {
      bound.run(this);
      return true;
    }
    const tool = this.#parts.tools.find(({ letter }) => letter === key);
    if (tool && !command && !alt && !shift) {
      this.take(tool.id);
      return true;
    }
    // What is selected answers the first tool's keys, whichever is in hand.
    const [first] = this.#parts.tools;
    return first !== this.#tool && (first?.key?.(input, this) ?? false);
  }

  keyUp(input: KeyInput): void {
    if (input.key === " ") {
      this.#spaced = false;
      if (!this.busy) this.#restore();
    } else this.#replay(input);
  }

  /** Moved and zoomed at a pace tuned by hand against Figma's (decision 0040). */
  wheel({ view, dx, dy, pinch, command, shift, glides = false }: WheelInput): void {
    this.#hand.stop();
    this.#flight = null;
    const turn = { x: 0, y: 0, grows: 0 };
    if (pinch) turn.grows = within(Math.LN10, (-dy * Math.LN2) / PINCH_DOUBLES);
    else if (command) turn.grows = within(NOTCH, -dy) / WHEEL_GROWS;
    else {
      turn.x = (shift ? dy || dx : dx) * WHEEL_MOVES;
      turn.y = shift ? 0 : dy * WHEEL_MOVES;
    }
    this.#goTo(this.#wheel.add(turn, view, this.#camera, glides));
    this.#again();
  }

  /**
   * What goes on without the pointer: the board thrown by the hand, on its way where a wheel's notch
   * leads, and scrolled by a drag held at the view's edge. Called once a frame; answers whether to call it at the next one too. After
   * `press()`, `move()` or `release()`, ask again.
   */
  tick(time: number): boolean {
    const passed = Math.min(LONGEST_FRAME, time - (this.#ticked ?? time));
    const scrolls = this.#phase.at === "dragging" && this.#phase.gesture.scrolls === true;
    const speed = scrolls && this.#last ? this.#edgeSpeed(this.#last.view) : null;
    const thrown = !speed && this.#hand.glide(passed, this);
    const rolled = this.#wheel.step(passed, this.#camera);
    if (rolled) this.#goTo(rolled);
    const flies = this.#fliesOn(time);
    this.#ticked = speed || thrown || rolled || flies ? time : null;
    if (speed && passed > 0) {
      const { x, y, zoom } = this.#camera;
      this.look({ x: x + (speed.x * passed) / zoom, y: y + (speed.y * passed) / zoom, zoom });
      this.#again();
    }
    return this.#ticked !== null;
  }

  /** A frame of the flight under way; whether there is another. */
  #fliesOn(time: number): boolean {
    const flight = this.#flight;
    if (!flight) return false;
    flight.since ??= time;
    const share = (time - flight.since) / flight.ms;
    if (share >= 1) this.#flight = null;
    this.#goTo(flight.at(share));
    return this.isFlying;
  }

  undo(): void {
    this.cancel();
    this.history.undo();
  }

  redo(): void {
    this.cancel();
    this.history.redo();
  }

  // What tools, constraints and commands do.

  /** Takes a tool in hand; with none named, the first. The one in hand goes on with its gesture. */
  take(id = this.#parts.tools[0].id): void {
    const tool = this.#parts.tools.find((one) => one.id === id);
    if (!tool) throw new Error(`No tool is named ${id}`);
    if (tool === this.#tool) return;
    this.cancel();
    this.#tool.leave?.(this);
    this.#tool = tool;
    this.#restore();
  }

  /** Selects these, but for one no longer on the board. */
  select(ids: Iterable<string>, entered: string | null = null): void {
    const next = new Set(this.board.items(ids).map(({ id }) => id));
    const { ids: was, entered: from } = this.#selection;
    if (from === entered && next.size === was.size && [...next].every((id) => was.has(id))) return;
    this.#selection = { ids: next, entered };
    this.#changed();
  }

  /** What of the selection hands may change: neither locked, nor in a section that goes with it. */
  free(): BoardItem[] {
    const items = this.board.items(this.board.roots(this.#selection.ids));
    return items.filter((item) => !this.board.isLocked(item));
  }

  /** One step of the history, for a command: what `change` writes is undone at once. */
  step(change: () => void): void {
    this.cancel();
    this.history.mark();
    change();
    this.history.mark();
  }

  /** Puts items on the board, and what follows from them, in one transaction. */
  write(items: readonly BoardItem[]): void {
    this.#transact({ put: items, removed: [] });
  }

  /** Removes items and all that they hold. */
  remove(ids: Iterable<string>): void {
    this.#transact({ put: [], removed: this.board.items(this.board.withHeld(ids)) });
  }

  /** The gesture under way, begun again: all it changed so far is taken back. */
  restart(): void {
    this.history.cancel();
    this.history.mark();
  }

  /** What the tools' constraints have to say of a gesture, until it ends. */
  constrain(held: Held): Constraints {
    this.#constraints = new Constraints(this.#parts.constraints ?? [], held, this);
    return this.#constraints;
  }

  /** Replaces what is shown over the board. */
  show(shown: Shown): void {
    const was = this.#shown;
    const same = (["hovered", "marquee", "box", "bare"] as const).every(
      (field) => was[field] === shown[field],
    );
    this.#shown = shown;
    // A constraint's guides change with no change of what is shown.
    if (!same || this.#constraints) this.#changed();
  }

  point(cursor: Cursor): void {
    const was = this.#cursor;
    const angle = (one: Cursor) => ("angle" in one ? one.angle : 0);
    if (was.kind === cursor.kind && angle(was) === angle(cursor)) return;
    this.#cursor = cursor;
    this.#changed();
  }

  open(item: BoardItem, byName = false): void {
    this.#parts.onOpen?.(item, byName);
  }

  /** The box about these as it stands at rest, and how it is resized. */
  #boxOf(items: readonly BoardItem[]): SelectionBox | null {
    const [only, ...others] = items;
    if (!only) return null;
    const locked = items.some((item) => this.board.isLocked(item));
    if (others.length > 0 || isLine(only)) {
      const alone = others.length === 0;
      // An arrow alone is held by its ends.
      if (alone && isLine(only) && only.kind === "arrow") return null;
      const box = this.board.boundsOf(items);
      return box && { box, angle: 0, resizes: !locked };
    }
    const { x, y, w, h } = only;
    const box: Bounds = { x, y, w, h };
    const isNote = only.typeName === "object" && only.kind === "note";
    return { box, angle: radians(angleOf(only)), resizes: !locked && !isNote };
  }

  #transact(written: Written): void {
    this.store.transact(() => {
      this.store.remove(written.removed.map(({ id }) => id));
      this.store.put(written.put);
      for (const follow of this.#parts.followers ?? []) follow(written, this);
    });
  }

  #pointer(input: PointerInput): Pointer {
    const board = toBoard(this.#camera, input.view);
    return { ...input, board, clicks: this.#pressed?.clicks ?? 1 };
  }

  /** The pointer where it is, the board or the keys having changed under it. */
  #again(): void {
    if (this.#last) this.move(this.#last);
  }

  /** Enter with a tool that draws, for who has no pointer: the gesture it stands for, played whole. */
  #enter({ key, repeat, shift, alt, command }: KeyInput): boolean {
    const by = this.#tool.entered;
    if (key !== "Enter" || !by || repeat || shift || alt || command) return false;
    const last = this.#last;
    const middle = { x: this.#size.width / 2, y: this.#size.height / 2 };
    const at = (part: number): PointerInput => ({
      view: { x: middle.x + by.x * part, y: middle.y + by.y * part },
      ...{ shift, alt, command, time: 0 },
    });
    this.press(at(-0.5));
    this.release(at(0.5));
    // The pointer never went there, nor pressed.
    this.#pressed = null;
    this.#last = last;
    this.#restore();
    return true;
  }

  /** Answers whether the key is a modifier's own. */
  #replay({ key, shift, alt, command }: KeyInput): boolean {
    if (!["Shift", "Alt", "Meta", "Control"].includes(key)) return false;
    if (this.#last) this.move({ ...this.#last, ...({ shift, alt, command } satisfies Modifiers) });
    return true;
  }

  #hover(pointer: Pointer): void {
    if (this.#tool.hover) this.#tool.hover(pointer, this);
    else this.point(this.#tool.cursor);
  }

  #rest(): void {
    this.#phase = REST;
    this.#constraints = null;
    this.history.mark();
    this.#restore();
  }

  #restore(): void {
    this.show({});
    this.#changed();
    this.point(this.#spaced ? this.#hand.cursor : this.#tool.cursor);
    if (!this.#spaced && this.#last) this.#hover(this.#pointer(this.#last));
  }

  #edgeSpeed(view: Point): Point | null {
    const along = (at: number, length: number) => {
      if (length === 0) return 0;
      const past = Math.max(EDGE - at, at - (length - EDGE));
      const share = Math.min(1, Math.max(0, past / EDGE));
      return share * EDGE_SPEED * (at < length / 2 ? -1 : 1);
    };
    const speed = { x: along(view.x, this.#size.width), y: along(view.y, this.#size.height) };
    return speed.x === 0 && speed.y === 0 ? null : speed;
  }

  #changed(): void {
    this.#interaction = null;
    for (const listener of [...this.#listeners]) listener();
  }
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
