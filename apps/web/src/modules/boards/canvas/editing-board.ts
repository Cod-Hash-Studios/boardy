import { arrange } from "@app/canvas/arrange/align";
import { restack } from "@app/canvas/arrange/order";
import { openEditor } from "@app/canvas/board-editor";
import { group, toggleLock, ungroup, unlockAll } from "@app/canvas/frames/commands";
import type { Bounds } from "@app/canvas/geometry/bounds";
import type { BoardItem, Section } from "@app/canvas/model/board-item";
import type { Diff } from "@app/canvas/model/diff";
import type { Camera } from "@app/canvas/render/camera";
import { AT_REST, type Interaction } from "@app/canvas/render/interaction";
import { Ruler } from "@app/canvas/render/ruler";
import { isWorded, labelSizeOf } from "@app/canvas/shapes/worded";
import type { Editor } from "@app/canvas/tools/editor";
import { LIVE_LIMITS } from "@app/types/modules/live/limits";
import type { Rect, Refusal } from "../engine/changes";
import { FIT_INSET, fitView, zoomToShow } from "../engine/fit";
import { RecordingStore } from "../engine/history";
import { isMac } from "../engine/keys";
import type { ApplyResult, PageSnapshot, PageStore } from "../engine/page-store";
import {
  type LiveLink,
  type LivePeerView,
  PlayedMark,
  PresenceLayer,
  type WrittenPart,
} from "../engine/presence";
import type { VideoLabels } from "../engine/video-layer";
import { AgentCamera } from "./agent-camera";
import type {
  Arrangement,
  BoardControls,
  BoardView,
  CanvasTool,
  DrawingStyle,
  ObjectStyle,
  Restacking,
} from "./board-controls";
import { type NoteKind, noteAt } from "./board-notes";
import { BoardScene } from "./board-scene";
import { listenClipboard } from "./clipboard";
import { cssOf, focusBoard, listen, listenClicks } from "./hands";
import type { LiveScreensOptions } from "./live-screens";
import { lookOf, sized, styled } from "./look";
import { NameField } from "./name-field";
import { Arrivals, dragOf, Others } from "./others";
import { PageEditing } from "./page-editing";
import { Ranks } from "./ranks";
import { ScreenHands, type ScreenHandsOptions } from "./screen-hands";
import { goingWith, type Placed, type Sending } from "./sending";
import { FACES } from "./theme";
import { WordsEditing, type WordsSelected } from "./words-editing";

/** Seen whole at this zoom or nearer, a screen is read: no part of it is looked at alone. */
const WHOLE_ZOOM = 0.5;

type Ids = readonly string[];
type Point = { x: number; y: number };

export interface EditingBoardOptions {
  readonly boardId: string;
  readonly store: PageStore;
  readonly camera: Camera | null;
  readonly worker: Worker;
  readonly tool: CanvasTool;
  readonly readOnly: boolean;
  /** What a zone and a section drawn are named until a person names them. */
  readonly names: { readonly zone: string; readonly section: string };
  /** What a visitor's cursor is named. */
  readonly visitorName: string;
  /** What is said and done in the screens' live pages. */
  readonly live: LiveScreensOptions;
  readonly video?: VideoLabels;
  readonly onElement?: ScreenHandsOptions["onElement"];
  readonly onScreenEdits?: ScreenHandsOptions["onScreenEdits"];
  readonly onElementStyle?: ScreenHandsOptions["onElementStyle"];
  /** A screen to open on. */
  readonly focus?: string;
  readonly onCamera: (camera: Camera) => void;
  readonly onSelection: (ids: Ids) => void;
  /** The tool in hand changed by itself: its letter, or the pointer back once a shape is drawn. */
  readonly onTool: (tool: CanvasTool) => void;
  /** What the page refused of a gesture, and where the pointer let go, in the window. */
  readonly onRefusal: (refusal: Refusal, at: Point) => void;
  readonly onFiles: (files: readonly File[], at: Point) => void;
  /** What was cut on another page is pasted on this one (BRD-72), or waits to be. */
  readonly onSent: (sending: Sending) => void;
  readonly onCut: () => void;
  readonly onImagesRemoved: (count: number, entryId: string) => void;
  readonly onRemovalEnded: (entryId: string) => void;
  /** Screens a read brought, none of them in view; `null` once one is. */
  readonly onArrived: (ids: ReadonlySet<string> | null) => void;
  /** An agent writes out of view, which the person may follow, or no longer (BRD-74). */
  readonly onAgentAway: (isAway: boolean) => void;
  /** What a screen reader calls the field words are typed in. */
  readonly wordsLabel: string;
  /** And the one a zone's or a section's name is typed in. */
  readonly nameLabels: { readonly zone: string; readonly section: string };
  /** A screen's name pressed twice: it is renamed (BRD-05). */
  readonly onRenameScreen: (id: string) => void;
  /** A part of the words typed is selected, or how it is written changed; `null`, none is any more. */
  readonly onWords: (selected: WordsSelected | null) => void;
  /** Someone else changed what this person wrote on: their words are a text of their own. */
  readonly onWordsSetApart: () => void;
  readonly onFailed: (error: unknown) => void;
  /** The browser gives no graphics card: the board is all there, and slow. */
  readonly onNoGpu: () => void;
}

/** How long after a hand on the board what is played beside it leaves the view where it is. */
const HELD_MS = 8000;

/**
 * A page of a board under a person's hands: the editor of `@app/canvas` over the page's own store,
 * and what it answers drawn. One clock runs both, a frame at a time and only while something moves:
 * the gesture's place, the canvas, the live pages and what is laid over them are of the same frame.
 */
export class EditingBoard implements BoardControls {
  readonly #host: HTMLElement;
  readonly #options: EditingBoardOptions;
  readonly #recording: RecordingStore | null;
  readonly #editing: PageEditing;
  readonly #editor: Editor;
  readonly #ruler: Ruler;
  readonly #words: WordsEditing;
  #name: NameField | null = null;
  /** What stands over the canvas at its right, in pixels: the prototype played beside it. */
  #aside = 0;
  #wordsTold = "null";
  readonly #ranks = new Ranks();
  readonly #presence: PresenceLayer;
  readonly #playing = new PlayedMark();
  readonly #screened = new Set<(screenId: string) => void>();
  /** When a hand was last on the board itself. */
  #heldAt = Number.NEGATIVE_INFINITY;
  readonly #views = new Set<(view: BoardView) => void>();
  readonly #menus = new Set<(at: Point, ids: Ids) => void>();
  readonly #stops: (() => void)[] = [];
  #scene: BoardScene | null = null;
  /** The pointer between the board and its screens' pages. */
  #pages: ScreenHands | null = null;
  /** How many wait for a click on the board (`onClick`). */
  #awaited = 0;
  /** Whether a click where the pointer is opens a link. */
  #isOnLink = false;
  #looks: ReturnType<typeof lookOf> | null = null;
  #frame = 0;
  #isClosed = false;
  #readOnly: boolean;
  /** What the scene was last given. */
  #drawn: PageSnapshot | null = null;
  #over: Interaction | null = null;
  #camera: Camera | null = null;
  #selection: ReadonlySet<string> | null = null;
  #tool: CanvasTool;
  /** Where the pointer was last, in the window. */
  #at: Point = { x: 0, y: 0 };
  #pointed: Point | null = null;
  #live: LiveLink | null = null;
  #offLive: (() => void) | null = null;
  #peers: ReadonlyMap<string, LivePeerView> = new Map();
  readonly #others: Others;
  readonly #arrivals: Arrivals;
  readonly #agents: AgentCamera;
  /** The last write of an agent's the page held. */
  #agentAt = "";
  readonly #parts = new Map<string, { sha256: string; at: number | null; isWaiting: boolean }>();
  /** Screens that arrived, said nothing of while the view goes to them. */
  #arrived: ReadonlySet<string> | null = null;
  #heardScreens: PageSnapshot["screens"] | null = null;
  #isBusy = false;
  /** Whether the frame under way has yet to draw: what asks for one meanwhile is drawn in it. */
  #willDraw = false;
  /** The last removal of images that was said. */
  #told: string | null;
  #following: { readonly userId: string; readonly taken?: () => void } | null = null;

  /** Fails when nothing the browser gives can draw it. */
  static async open(host: HTMLElement, options: EditingBoardOptions): Promise<EditingBoard> {
    const board = new EditingBoard(host, options);
    try {
      await board.#open();
    } catch (error) {
      board.close();
      throw error;
    }
    return board;
  }

  private constructor(host: HTMLElement, options: EditingBoardOptions) {
    const { store } = options;
    this.#host = host;
    this.#options = options;
    this.#recording = store instanceof RecordingStore ? store : null;
    this.#readOnly = options.readOnly;
    this.#editing = new PageEditing(store, (result) => this.#applied(result));
    const looks = () => this.#looks;
    const ruler = new Ruler(FACES, () => this.#measureAgain());
    this.#ruler = ruler;
    const opened = openEditor({
      store: this.#editing.store,
      newId: () => crypto.randomUUID(),
      names: options.names,
      looks: {
        shape: () => looks()?.shape ?? {},
        line: () => looks()?.line ?? {},
        arrow: () => looks()?.arrow ?? {},
        stroke: () => looks()?.stroke ?? {},
      },
      followers: [this.#editing.keepScreens],
      labelSize: (arrow) => labelSizeOf(arrow, ruler.measureOf),
      onOpen: (item, byName) => {
        if (this.#readOnly) return;
        if (isWorded(item)) this.#words.open(item);
        else if (item.typeName === "section") this.#rename(item);
        else if (byName && item.typeName === "screen") options.onRenameScreen(item.id);
      },
      onWrite: (at) => {
        if (!this.#readOnly) this.#words.write(at);
      },
      runs: () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    this.#editor = opened.editor;
    this.#editing.attach(this.#editor);
    this.#others = new Others({
      withHeld: (ids) => this.#editor.board.withHeld(ids),
      isMine: (id) => this.#editing.isMine(id),
      wake: () => this.#wake(),
    });
    this.#arrivals = new Arrivals(store.read().screens.keys(), {
      placeOf: (id) => this.page.read().screens.get(id),
      view: () => this.#inView(),
      tell: (ids) => this.#tellArrived(ids),
    });
    this.#agentAt = this.#agentWrites().at;
    this.#agents = new AgentCamera({
      placeOf: (id) => this.page.read().screens.get(id),
      view: () => this.#clearView(),
      zoom: () => this.#editor.camera.zoom,
      partOf: (id) => this.#partOf(id),
      isFree: () => this.#isFree,
      isStill: () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      isTold: (id) => this.#arrivals.isUnseen(id),
      go: (box) => {
        this.#editor.fly(fitView(box, this.#editor.size, this.#aside));
        this.#wake();
      },
      stop: () => this.#editor.stopFlight(),
      offer: options.onAgentAway,
    });
    this.#words = new WordsEditing({
      host,
      editor: this.#editor,
      ruler,
      faces: FACES,
      label: options.wordsLabel,
      look: () => looks()?.text ?? {},
      inkOf: (id) => this.#scene?.wordsInkOf(id) ?? "",
      onTyping: (isTyped) => this.#editing.type(isTyped),
      onTyped: (id) => this.#scene?.setTyped(id),
      isWritten: (id) => this.#scene?.isWritten(id) ?? true,
      heldOf: (id) => this.#editing.heldOf(id),
      onSetApart: options.onWordsSetApart,
      onChange: () => this.#wake(),
    });
    this.#presence = new PresenceLayer(options.visitorName);
    host.append(this.#playing.root, this.#presence.root);
    this.#tool = options.tool;
    this.#editor.take(options.readOnly ? "hand" : options.tool);
    this.#stops.push(
      this.#editing.store.listen((diff) => {
        this.#ranks.heard(diff);
        this.#hearScreens(diff);
        this.#wake();
      }),
      // What the records say nothing of, a screen's new image, is drawn too.
      store.subscribe(() => {
        this.#hearAgents();
        this.#wake();
      }),
      this.#listenGestures(),
      () => this.#agents.close(),
      this.#editor.listen(() => this.#heard()),
      () => this.#others.close(),
      () => this.#editing.close(),
      () => opened.close(),
    );
    this.#told = this.#recording?.history.top()?.id ?? null;
    if (this.#recording) this.#recording.history.onEnded = options.onRemovalEnded;
  }

  async #open(): Promise<void> {
    const { camera, worker, live, video, focus, onFailed, onNoGpu } = this.#options;
    const scene = await BoardScene.open(this.#host, {
      page: this.#editing.shown,
      camera,
      worker,
      live,
      video,
      onNeedsFrame: () => {
        if (!this.#willDraw) this.#wake();
      },
      onCamera: (at) => {
        this.#options.onCamera(at);
        this.#sendContext();
        this.#arrivals.look();
        this.#agents.rested();
      },
      onDrawn: () => this.#follow(),
      onFailed,
      onNoGpu,
    });
    this.#scene = scene;
    this.#stops.unshift(() => scene.close());
    if (this.#isClosed) return scene.close();
    this.#editor.setSize(scene.size);
    this.#editor.look(scene.camera);
    this.#stops.unshift(
      listen(this.#host, {
        editor: this.#editor,
        nameAt: (view) => scene.nameAt(view),
        undo: () => void this.undo(),
        redo: () => void this.redo(),
        mayWrite: () => !this.#readOnly,
        fit: (what) => this.fit(what === "page" ? undefined : this.#editor.selection.ids),
        onMenu: (at) => {
          for (const tell of this.#menus) tell(at, [...this.#editor.selection.ids]);
        },
        onHeld: (held) => this.#editing.hold(held),
        onTaken: () => this.#takeBack(),
        onPoint: (at) => {
          this.#pointed = at;
          this.#sendMove();
        },
        onInput: () => this.#wake(),
      }),
      this.#listenFiles(),
      this.#listenLinks(),
      listenClipboard(this.#host, {
        editor: this.#editor,
        boardId: this.#options.boardId,
        page: () => this.page.read(),
        onCut: this.#options.onCut,
        onSent: this.#options.onSent,
        mayWrite: () => !this.#readOnly,
        at: () => this.#pointed ?? this.centre(),
        onFiles: this.#options.onFiles,
        onText: (text, at) => this.#words.paste(text, at),
      }),
    );
    const pages = new ScreenHands(this.#host, {
      editor: this.#editor,
      screens: scene.live,
      mayWrite: () => !this.#readOnly,
      isAwaited: () => this.#awaited > 0,
      onElement: this.#options.onElement,
      onScreenEdits: this.#options.onScreenEdits,
      onElementStyle: this.#options.onElementStyle,
    });
    this.#pages = pages;
    this.#stops.unshift(() => pages.close());
    if (focus && this.page.read().screens.has(focus)) this.fit(new Set([focus]));
    this.#wake();
  }

  close(): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    cancelAnimationFrame(this.#frame);
    this.#offLive?.();
    this.#words.destroy();
    this.#name?.close();
    this.#editor.cancel();
    for (const stop of this.#stops.splice(0)) stop();
    this.#presence.root.remove();
    this.#playing.root.remove();
  }

  setTool(tool: CanvasTool, readOnly: boolean): void {
    this.#readOnly = readOnly;
    if (readOnly) {
      this.#words.close();
      this.#name?.close();
      this.#recording?.history.leave();
    }
    this.#tool = tool;
    this.#editor.take(readOnly ? "hand" : tool);
    this.#pages?.takeBack();
    this.#wake();
  }

  addNote(kind: NoteKind): void {
    if (this.#readOnly) return;
    const { board, newId } = this.#editor;
    const isTaken = (box: Bounds) => board.near(box).some(({ typeName }) => typeName === "object");
    this.#words.add(noteAt(kind, this.centre(), newId(), isTaken));
  }

  /** The words typed are kept, and their field closed. */
  leaveWords(): void {
    this.#words.close();
  }

  // The clock.

  #wake(): void {
    if (this.#frame || this.#isClosed || !this.#scene) return;
    this.#frame = requestAnimationFrame((time) => this.#step(time));
  }

  #step(time: number): void {
    this.#frame = 0;
    const scene = this.#scene;
    if (!scene) return;
    this.#willDraw = true;
    const editor = this.#editor;
    editor.setSize(scene.size);
    const goesOn = editor.tick(time);
    const page = this.#others.over(this.#editing.shown, time);
    // A press and a key find what others drag where it is seen, and back where it was once given up.
    this.#editing.meet(page);
    if (page !== this.#drawn) {
      this.#drawn = page;
      scene.show(page, this.#ranks.read(this.#editing.store.values()));
    }
    if (editor.camera !== this.#camera) {
      this.#camera = editor.camera;
      scene.look(editor.camera);
    }
    // Nothing of the hand's over words being typed: an outline would cross them.
    const over = this.#words.field ? AT_REST : editor.interaction;
    if (over !== this.#over) {
      this.#over = over;
      scene.interact(over);
      this.#pages?.follow();
    }
    this.#host.style.cursor = this.#isOnLink ? "var(--cursor-pointer)" : cssOf(editor.cursor);
    this.#willDraw = false;
    scene.draw();
    this.#tellWords();
    if (goesOn || this.#words.isResting) this.#wake();
  }

  #rename(section: Section): void {
    this.#name?.close();
    this.#name = new NameField(section, {
      host: this.#host,
      editor: this.#editor,
      label: this.#options.nameLabels[section.parentId === null ? "zone" : "section"],
      nameOf: (id) => this.#scene?.nameOf(id) ?? null,
      onClose: () => {
        this.#name = null;
        this.#wake();
      },
    });
  }

  #tellWords(): void {
    const selected = this.#words.selected;
    const told = JSON.stringify(selected?.at ?? null);
    if (told === this.#wordsTold) return;
    this.#wordsTold = told;
    this.#options.onWords(selected);
  }

  /** A face is there at last: an arrow opens for its words as they are now drawn. */
  #measureAgain(): void {
    const labelled = [...this.#editing.store.values()].filter(
      (item) => item.typeName === "object" && item.kind === "arrow" && item.label,
    );
    this.#editor.refresh(new Set(labelled.map(({ id }) => id)));
    this.#wake();
  }

  /** In the frame the canvas is drawn in. */
  #follow(): void {
    this.#words.place();
    this.#name?.place();
    const view = this.view();
    for (const tell of this.#views) tell(view);
    const page = this.#drawn ?? this.page.read();
    this.#presence.draw(this.#peers, page, this.#editor.camera);
    this.#playing.draw(page, this.#editor.camera);
  }

  #heard(): void {
    const { busy, selection, tool } = this.#editor;
    // Let go: the others are told, or they would draw the drag over what it wrote.
    if (this.#isBusy && !busy) this.#sendMove();
    if (this.#isBusy !== busy) this.#scene?.hold(busy);
    this.#isBusy = busy;
    if (selection.ids !== this.#selection) {
      this.#selection = selection.ids;
      this.#options.onSelection([...selection.ids]);
      const [only, ...others] = selection.ids;
      if (only && others.length === 0 && this.page.read().screens.has(only))
        for (const tell of this.#screened) tell(only);
      this.#scene?.live.select([...selection.ids]);
      this.#sendContext();
    }
    if (tool !== this.#tool && !this.#readOnly) {
      // The editor's own tools are the bar's.
      this.#tool = tool as CanvasTool;
      this.#options.onTool(this.#tool);
    }
    this.#wake();
  }

  #hearScreens({ added, removed }: Diff<BoardItem>): void {
    const isScreen = ({ typeName }: BoardItem) => typeName === "screen";
    if (added.size > 0)
      this.#arrivals.came([...added.values()].filter(isScreen).map(({ id }) => id));
    if (removed.size > 0) this.#arrivals.look();
  }

  // What an agent writes (BRD-74).

  /** The screens an agent wrote since `after`, and when the last was. */
  #agentWrites(after = ""): { ids: string[]; at: string } {
    const ids: string[] = [];
    let at = after;
    for (const { id, byAgent, writtenAt = "" } of this.page.read().screens.values()) {
      if (!byAgent || writtenAt <= after) continue;
      ids.push(id);
      if (writtenAt > at) at = writtenAt;
    }
    return { ids, at };
  }

  #hearAgents(): void {
    const { screens } = this.page.read();
    if (screens === this.#heardScreens) return;
    this.#heardScreens = screens;
    const { ids, at } = this.#agentWrites(this.#agentAt);
    this.#agentAt = at;
    this.#agents.wrote(ids);
  }

  /** What an agent last changed of a screen; two parts changed before it was looked at are its page. */
  #hearWritten({ screenId, sha256, at }: WrittenPart): void {
    const isWaiting = this.#parts.get(screenId)?.isWaiting ?? false;
    this.#parts.set(screenId, { sha256, at: isWaiting ? null : at, isWaiting: true });
  }

  /** Where that stands on the board, for a screen too long to be read whole. */
  #partOf(id: string): Promise<Rect | null> | null {
    const part = this.#parts.get(id);
    const screen = this.page.read().screens.get(id);
    if (part) part.isWaiting = false;
    if (!part || part.at === null || !screen) return null;
    if (fitView(screen, this.#editor.size, this.#aside).zoom >= WHOLE_ZOOM) return null;
    const located = this.#scene?.live.layer.locate(id, part.sha256, part.at);
    return (
      located?.then((frame) => {
        const now = this.page.read().screens.get(id);
        return frame && now && frame.w > 0 && frame.h > 0
          ? { x: now.x + frame.x, y: now.y + frame.y, w: frame.w, h: frame.h }
          : null;
      }) ?? null
    );
  }

  /** Whether the person is at nothing on the board. */
  get #isFree(): boolean {
    const { busy, selection, tool } = this.#editor;
    const isAt = busy || selection.ids.size > 0 || this.#words.field || this.#name;
    const isLooking = tool === "select" || tool === "hand";
    return (
      !isAt &&
      isLooking &&
      !this.#following &&
      this.#playing.id === null &&
      this.#awaited === 0 &&
      !this.#scene?.live.layer.used
    );
  }

  /** Any gesture on the page, the panels' too, gives the person the view. */
  #listenGestures(): () => void {
    const abort = new AbortController();
    const touched = () => {
      this.#agents.touched();
      // The view was going to them: they are said after all.
      if (this.#arrived) this.#options.onArrived(this.#arrived);
      this.#arrived = null;
    };
    for (const type of ["pointerdown", "wheel", "keydown", "gesturestart"])
      window.addEventListener(type, touched, {
        signal: abort.signal,
        capture: true,
        passive: true,
      });
    for (const type of ["pointerdown", "wheel", "gesturestart"])
      this.#host.addEventListener(type, () => (this.#heldAt = performance.now()), {
        signal: abort.signal,
        capture: true,
        passive: true,
      });
    return () => abort.abort();
  }

  // What the person plays beside the board (PRO-27).

  play(screenId: string | null, colour: string): void {
    const was = this.#playing.id;
    this.#playing.set(screenId, colour);
    this.#wake();
    // Left selected, the screen gone from would not be pressed again.
    const [only, ...others] = this.#editor.selection.ids;
    const isGoneFrom = only && others.length === 0 && this.page.read().screens.has(only);
    if (screenId && screenId !== was && isGoneFrom && only !== screenId) this.#editor.select([]);
    const place = screenId === was || !screenId ? null : this.page.read().screens.get(screenId);
    if (!place || this.#following || performance.now() - this.#heldAt < HELD_MS) return;
    const camera = fitView(place, this.#editor.size, this.#aside);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) this.#lookFrom(camera);
    else this.#editor.fly(camera);
    this.#wake();
  }

  onScreen(tell: (screenId: string) => void): () => void {
    const abort = new AbortController();
    this.#screened.add(tell);
    abort.signal.addEventListener("abort", () => this.#screened.delete(tell));
    // Who may not arrange selects nothing.
    listenClicks(this.#host, abort.signal, (event) => {
      const { board } = this.#editor;
      if (!this.#readOnly || this.#awaited > 0) return;
      const at = this.pageAt(event);
      const under = board.near({ ...at, w: 0, h: 0 }).sort((a, b) => board.compare(b, a));
      const top = under.find((item) => board.geometry(item).distanceTo(at) <= 0);
      if (top?.typeName === "screen") tell(top.id);
    });
    return () => abort.abort();
  }

  #tellArrived(ids: ReadonlySet<string> | null): void {
    if (ids === null) {
      this.#arrived = null;
      this.#options.onArrived(null);
      return;
    }
    // Once the page told the agent's writes too, which may take the view there.
    queueMicrotask(() => {
      if (this.#isClosed) return;
      if (this.#agents.isGoingTo(ids)) this.#arrived = ids;
      else this.#options.onArrived(ids);
    });
  }

  setAgents(on: boolean): void {
    this.#agents.set(on);
  }

  followAgents(): void {
    this.#editor.select([]);
    this.#agents.follow();
  }

  #applied({ skipped }: ApplyResult): void {
    const entry = this.#recording?.history.top();
    if (entry && entry.images > 0 && entry.id !== this.#told) {
      this.#told = entry.id;
      this.#options.onImagesRemoved(entry.images, entry.id);
    }
    const [refused] = skipped;
    if (!refused) return;
    const { change, reason } = refused;
    const id = change.type === "node.create" ? change.node.id : change.id;
    this.#options.onRefusal({ id, reason }, this.#at);
  }

  /** An image dropped goes where it lands: the shell sends it and places it (BRD-06). */
  #listenFiles(): () => void {
    const abort = new AbortController();
    const { signal } = abort;
    this.#host.addEventListener(
      "pointerup",
      ({ clientX: x, clientY: y }) => (this.#at = { x, y }),
      {
        signal,
        capture: true,
      },
    );
    this.#host.addEventListener("dragover", (event) => event.preventDefault(), { signal });
    this.#host.addEventListener(
      "drop",
      (event) => {
        event.preventDefault();
        const files = [...(event.dataTransfer?.files ?? [])];
        if (files.length > 0 && !this.#readOnly) this.#options.onFiles(files, this.pageAt(event));
      },
      { signal },
    );
    return () => abort.abort();
  }

  /** A click on words that lead somewhere opens it in a tab of its own. */
  #listenLinks(): () => void {
    const abort = new AbortController();
    const { signal } = abort;
    listenClicks(this.#host, signal, (event) => {
      const link = this.#linkUnder(event);
      if (link) window.open(link, "_blank", "noopener,noreferrer");
    });
    this.#host.addEventListener(
      "pointermove",
      (event) => (this.#isOnLink = event.buttons === 0 && this.#linkUnder(event) !== null),
      { signal, capture: true },
    );
    return () => abort.abort();
  }

  /** The link under a hand that opens one: with ⌘, or the hand tool, which takes nothing else. */
  #linkUnder(event: PointerEvent): string | null {
    const { board, tool } = this.#editor;
    const command = isMac() ? event.metaKey : event.ctrlKey;
    if (this.#awaited > 0 || !(command || tool === "hand")) return null;
    const at = this.pageAt(event);
    // Whatever is locked too: what is over the words hides them, or is hollow.
    const items = board.near({ ...at, w: 0, h: 0 }).sort((a, b) => board.compare(b, a));
    for (const item of items) {
      const link = this.#scene?.linkAt(item.id, at) ?? null;
      if (link !== null) return link;
      if (board.geometry(item).distanceTo(at) <= 0) return null;
    }
    return null;
  }

  pageAt({ clientX, clientY }: Pick<MouseEvent, "clientX" | "clientY">): Point {
    const box = this.#host.getBoundingClientRect();
    const { x, y, zoom } = this.#editor.camera;
    return { x: (clientX - box.left) / zoom + x, y: (clientY - box.top) / zoom + y };
  }

  // The view.

  /** The page's scroll: the opposite of the point the view starts from. */
  view(): BoardView {
    const { x, y, zoom } = this.#editor.camera;
    return { x: -x, y: -y, zoom };
  }

  centre(): Point {
    const { x, y, zoom } = this.#editor.camera;
    const { width, height } = this.#editor.size;
    return { x: x + (width - this.#aside) / 2 / zoom, y: y + height / 2 / zoom };
  }

  leaveAside(width: number): void {
    this.#aside = width;
  }

  fit(ids?: ReadonlySet<string>): void {
    const { board, size } = this.#editor;
    const items = ids ? board.items(ids) : [...this.#editing.store.values()];
    const box = board.boundsOf(items);
    if (box) this.#lookFrom(fitView(box, size, this.#aside));
    else if (!ids) this.#lookFrom({ x: -size.width / 2, y: -size.height / 2, zoom: 1 });
  }

  show(ids: ReadonlySet<string>): void {
    if (ids.size > 0 && this.#editor.board.items(ids).length === 0) return;
    this.#editor.select(ids);
    this.fit(ids);
  }

  select(ids: Ids): void {
    this.#editor.select([...this.#editor.board.roots(new Set(ids))]);
  }

  going(ids: Ids): readonly Placed[] {
    let things: readonly Placed[] = [];
    this.#on(ids, (editor) => {
      things = goingWith(editor, this.page.read());
    });
    return things;
  }

  #lookFrom(camera: Camera): void {
    this.#editor.look(camera);
    // Told at once: the bar reads the zoom there.
    this.#options.onCamera(camera);
  }

  onView(tell: (view: BoardView) => void): () => void {
    this.#views.add(tell);
    tell(this.view());
    return () => this.#views.delete(tell);
  }

  onClick(tell: (at: Point) => void): () => void {
    const abort = new AbortController();
    const { signal } = abort;
    this.#awaited++;
    this.#pages?.takeBack();
    signal.addEventListener("abort", () => this.#awaited--);
    listenClicks(this.#host, signal, (event) => tell(this.pageAt(event)));
    return () => abort.abort();
  }

  onMenu(tell: (at: Point, ids: Ids) => void): () => void {
    this.#menus.add(tell);
    return () => this.#menus.delete(tell);
  }

  focus(): void {
    focusBoard(this.#host);
  }

  pickElements(...picked: Parameters<ScreenHands["pickElements"]>): void {
    this.#pages?.pickElements(...picked);
  }

  hoverElement(...hovered: Parameters<ScreenHands["hoverElement"]>): void {
    this.#pages?.hoverElement(...hovered);
  }

  previewElement(...tried: Parameters<ScreenHands["previewElement"]>): void {
    this.#pages?.previewElement(...tried);
  }

  /** A screen's change by its own page on its way, then written (its file's SHA-256) or refused. */
  screenEditing(id: string): void {
    this.#scene?.live.layer.ownEditing(id);
  }

  screenEdited(id: string, sha256: string | null): void {
    this.#scene?.live.layer.ownEdited(id, sha256);
  }

  /** The board's `filesSeal`, from each read of it. */
  setFilesSeal(seal: string): void {
    this.#scene?.live.setFilesSeal(seal);
  }

  repaint(): void {
    this.#scene?.repaint();
  }

  // The page.

  get page(): Pick<PageStore, "subscribe" | "read"> {
    return this.#options.store;
  }

  /** This person's own gestures alone, as the page's history keeps them (BRD-21 to BRD-28). */
  undo(entryId?: string): Promise<void> {
    return this.#back((recording, busy) => recording.undo(entryId, busy));
  }

  redo(): Promise<void> {
    return this.#back((recording, busy) => recording.redo(busy));
  }

  async #back(
    go: (recording: RecordingStore, busy: () => ReadonlySet<string>) => Promise<unknown>,
  ): Promise<void> {
    if (!this.#recording || this.#readOnly || this.#editor.busy) return;
    this.#words.close();
    this.#editing.write();
    // What another holds in a drag counts as changed.
    await go(this.#recording, () => this.#others.held);
  }

  arrange(ids: Ids, how: Arrangement): void {
    this.#on(ids, (editor) => arrange(editor, how));
  }

  restack(ids: Ids, how: Restacking): void {
    this.#on(ids, (editor) => restack(editor, how));
  }

  group(ids: Ids): void {
    this.#on(ids, group);
  }

  ungroup(ids: Ids): void {
    this.#on(ids, ungroup);
  }

  lock(ids: Ids, locked: boolean): void {
    const { board } = this.#editor;
    const others = board.items(ids).filter((item) => (item.locked === true) !== locked);
    if (others.length === 0) return;
    this.#on(
      others.map(({ id }) => id),
      toggleLock,
    );
    if (locked) this.#editor.select([]);
  }

  unlockAll(): void {
    if (!this.#readOnly) unlockAll(this.#editor);
  }

  get anyLocked(): boolean {
    return [...this.#editing.store.values()].some(({ locked }) => locked);
  }

  remove(ids: Ids): void {
    this.#on(ids, (editor) => editor.step(() => editor.remove(editor.free().map(({ id }) => id))));
  }

  recolor(ids: Ids, color: string | null): void {
    this.#change(ids, (item) => (item.typeName === "screen" ? item : { ...item, color }));
  }

  resize(ids: Ids, size: { w?: number; h?: number }): void {
    this.#change(ids, (item) => sized(item, size));
  }

  restyle(ids: Ids, style: ObjectStyle): void {
    this.#change(ids, (item) => (item.typeName === "object" ? styled(item, style) : item));
  }

  inkOf(): string {
    return this.#scene?.ink ?? "";
  }

  setDefaults(style: DrawingStyle): void {
    this.#looks = lookOf(style);
  }

  /** A command of the editor's, which is about what is selected. */
  #on(ids: Ids, command: (editor: Editor) => void): void {
    if (this.#readOnly) return;
    this.#editor.cancel();
    this.#editor.select(ids, this.#editor.selection.entered);
    command(this.#editor);
  }

  #change(ids: Ids, change: (item: BoardItem) => BoardItem): void {
    const editor = this.#editor;
    if (!this.#readOnly) editor.step(() => editor.write(editor.board.items(ids).map(change)));
  }

  // The others (BRD-08, BRD-44).

  connect(live: LiveLink | null): void {
    this.#offLive?.();
    this.#live = live;
    this.#peers = new Map();
    this.#others.hear(this.#peers);
    const offWritten = live?.onWritten?.((written) => this.#hearWritten(written));
    const offMoves =
      live?.onMoves((peers) => {
        this.#peers = peers;
        this.#others.hear(peers);
        this.#track();
        this.#wake();
      }) ?? null;
    this.#offLive = () => {
      offWritten?.();
      offMoves?.();
    };
    this.#sendContext();
    this.#wake();
  }

  setCursors(on: boolean): void {
    this.#presence.root.hidden = !on;
  }

  setLoops(on: boolean): void {
    this.#scene?.setLoops(on);
  }

  setGround(ground: "plain" | "dots" | "grid"): void {
    this.#scene?.setGround(ground);
  }

  /** Its images are its own: none that loads in the view changes it. */
  async svgOf(ids: Ids): Promise<string | null> {
    return this.#scene?.svgOf(this.#editor.board.withHeld(ids), this.#ruler) ?? null;
  }

  capture(side: number): Promise<HTMLCanvasElement | null> {
    return this.#scene?.capture(side) ?? Promise.resolve(null);
  }

  follow(userId: string | null, taken?: () => void): void {
    this.#following = userId === null ? null : { userId, taken };
    this.#track();
  }

  #track(): void {
    if (!this.#following) return;
    const { userId } = this.#following;
    const { pageId, screens } = this.page.read();
    const { size } = this.#editor;
    // Who plays the prototype has no view of the board: the screen before them is what shows (BRD-73).
    for (const { userId: who, plays } of this.#peers.values()) {
      const place = who === userId && plays ? screens.get(plays) : undefined;
      if (!place) continue;
      this.#lookFrom(fitView(place, size, this.#aside));
      return;
    }
    for (const peer of this.#peers.values()) {
      if (peer.userId !== userId || peer.pageId !== pageId || !peer.view) continue;
      const { x, y, w, h } = peer.view;
      const zoom = zoomToShow(peer.view, size);
      this.#lookFrom({
        x: x + w / 2 - size.width / 2 / zoom,
        y: y + h / 2 - size.height / 2 / zoom,
        zoom,
      });
      return;
    }
  }

  #takeBack(): void {
    const followed = this.#following;
    this.#following = null;
    followed?.taken?.();
  }

  #sendMove(): void {
    const page = this.page.read();
    const isMine = (id: string) => this.#editing.isMine(id);
    this.#live?.move(page.pageId, this.#pointed, dragOf(this.#editor, page, isMine));
  }

  /** What this person looks at, for their own agents: the selection and the part in view. */
  #sendContext(): void {
    const { selection } = this.#editor;
    this.#live?.context(this.page.read().pageId, {
      selection: [...selection.ids].slice(0, LIVE_LIMITS.selection),
      view: this.#inView(),
    });
  }

  /** The part of the page in view that no bar covers. */
  #clearView(): Rect {
    const { x, y, w, h } = this.#inView();
    const { zoom } = this.#editor.camera;
    const { top, right, bottom, left } = FIT_INSET;
    return {
      x: x + left / zoom,
      y: y + top / zoom,
      w: Math.max(1, w - (left + right + this.#aside) / zoom),
      h: Math.max(1, h - (top + bottom) / zoom),
    };
  }

  /** The part of the page in view. */
  #inView(): Rect {
    const { camera, size } = this.#editor;
    const { x, y, zoom } = camera;
    return { x, y, w: size.width / zoom, h: size.height / zoom };
  }
}
