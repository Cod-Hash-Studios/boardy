import type { Point } from "@app/canvas/geometry/bounds";
import { MAX_ZOOM, MIN_ZOOM, zoomAt } from "@app/canvas/render/camera";
import type { Editor } from "@app/canvas/tools/editor";
import type { Cursor, KeyInput, PointerInput } from "@app/canvas/tools/tool";
import { chordOf, isField, isMac } from "../engine/keys";
import { zoomedByBrowser } from "../engine/page-zoom";

/** What a wheel's line stands for, in pixels, where the browser counts in lines. */
const LINE_PX = 33;
/**
 * Counted in pixels, a mouse's wheel turns by this much a notch at least: 100, less where the system
 * enlarges what it shows, 67 at 150 %. Two fingers that spread go by less an event.
 */
const NOTCH_PX = 50;
/** How far a press may be let go from where it landed, and still be a click. */
const SLOP_PX = 4;
/** Wider than a thumb laid flat, a contact is a palm: 23 mm, at a tablet's 132 pixels an inch. */
const PALM_PX = 120;
/** What a wheel turns by as two fingers spread, for each time `e` they are further apart: Chrome's. */
const SPREAD_PX = 100;
/** What ⌘+ and ⌘− go by. */
const ZOOM_STEP = 1.25;

export interface HandsOptions {
  readonly editor: Editor;
  /** Whose name is at a point of the view, on the board as it is drawn. */
  readonly nameAt: (view: { x: number; y: number }) => string | null;
  readonly undo: () => void;
  readonly redo: () => void;
  /** Whether this person may write: with none, the keys are the page's. */
  readonly mayWrite: () => boolean;
  /** The whole page, or what is selected, in view. */
  readonly fit: (what: "page" | "selection") => void;
  /** The secondary button, or the menu's key: where in the window, once what is under it is selected. */
  readonly onMenu: (at: { x: number; y: number }) => void;
  /** A key of the board's is down, then let go: what it repeats is one act. */
  readonly onHeld: (held: boolean) => void;
  /** The person looks around by themselves: no one is followed any more. */
  readonly onTaken: () => void;
  /** Where the pointer is on the page, `null` once it left. */
  readonly onPoint: (at: { x: number; y: number } | null) => void;
  /** After each event: the editor's clock may have to run. */
  readonly onInput: () => void;
}

/**
 * Gives the board the keyboard. The ring about it is for who comes to it with Tab: given by a press
 * or as a field closes, what is selected says where the keys go.
 */
export function focusBoard(host: HTMLElement): void {
  host.focus({ preventScroll: true, focusVisible: false });
}

/** Whether the focus is on what holds the board, where it falls once what had it is gone. */
const isAround = (host: HTMLElement, { target }: Event): boolean =>
  target instanceof Node && target !== host && target.contains(host);

/** On the board or around it: a field, a panel, a menu or a dialog keeps its own keys. */
export const isForBoard = (host: HTMLElement, event: Event): boolean =>
  !isField(event.target) &&
  (isAround(host, event) || (event.target instanceof Node && host.contains(event.target)));

/**
 * The browser's pointer, wheel and keys, as the editor hears them. Returns how to stop. The clock
 * they are dated on is a frame's own.
 */
export function listen(host: HTMLElement, options: HandsOptions): () => void {
  const { editor, onInput } = options;
  const abort = new AbortController();
  const { signal } = abort;
  const mac = isMac();

  const viewOf = ({ clientX, clientY }: MouseEvent) => {
    const box = host.getBoundingClientRect();
    return { x: clientX - box.left, y: clientY - box.top };
  };
  const heldOf = (event: MouseEvent | KeyboardEvent) => ({
    shift: event.shiftKey,
    alt: event.altKey,
    command: mac ? event.metaKey : event.ctrlKey,
  });
  /** How hard a pen presses, or did last: lifted, it is told at 0. */
  let pressure = 0;
  const pointerOf = (event: MouseEvent, button = 0): PointerInput => {
    const view = viewOf(event);
    const named = options.nameAt(view);
    const isPen = event instanceof PointerEvent && event.pointerType === "pen";
    if (isPen && event.pressure > 0) pressure = event.pressure;
    return {
      ...{ view, time: event.timeStamp, button, ...heldOf(event) },
      ...(named === null ? {} : { named }),
      // Not a mouse's nor a finger's: the same all along, or the size of its contact.
      ...(isPen ? { pressure } : {}),
    };
  };
  const keyOf = (event: KeyboardEvent): KeyInput => ({
    key: event.key,
    code: event.code,
    repeat: event.repeat,
    ...heldOf(event),
  });
  const on = <K extends keyof HTMLElementEventMap>(
    type: K,
    hear: (event: HTMLElementEventMap[K]) => void,
  ) =>
    host.addEventListener(
      type,
      (event) => {
        hear(event);
        onInput();
      },
      { signal, passive: false },
    );

  /** On a Mac, Ctrl and a press is the secondary button's: `contextmenu` says it. */
  const isSecondary = (event: PointerEvent) => event.button === 2 || (mac && event.ctrlKey);

  /** The fingers on the board, where each was last seen. */
  const fingers = new Map<number, Point>();
  /** Two fingers have the view, until the last one is lifted. */
  let looking = false;
  /** What pressed last. */
  let pressed = "";
  /** A pen draws with the pencil: until another tool is in hand, a finger is the hand that holds it. */
  let isPens = false;
  const stopTools = editor.listen(() => {
    if (editor.tool !== "pencil") isPens = false;
  });
  /** Of the fingers, the editor hears only one that is alone. */
  const isHeard = ({ isPrimary, pointerId, pointerType }: PointerEvent) =>
    isPrimary && (pointerType !== "touch" || (!looking && !isPens && fingers.has(pointerId)));
  /** One of two fingers moved: what was between them stays between them, as far apart as they are. */
  const pinch = (from: Point, to: Point, still: Point) => {
    const between = (one: Point) => ({ x: (one.x + still.x) / 2, y: (one.y + still.y) / 2 });
    const apart = (one: Point) => Math.max(1, Math.hypot(one.x - still.x, one.y - still.y));
    const [was, now] = [between(from), between(to)];
    const { x, y, zoom } = zoomAt(
      editor.camera,
      was,
      (editor.camera.zoom * apart(to)) / apart(from),
    );
    editor.look({ x: x - (now.x - was.x) / zoom, y: y - (now.y - was.y) / zoom, zoom });
  };

  /** A pointer lifted; whether the editor heard it until then. */
  const lift = (event: PointerEvent): boolean => {
    const wasHeard = isHeard(event);
    if (fingers.delete(event.pointerId) && fingers.size === 0) looking = false;
    return wasHeard;
  };

  on("pointerdown", (event) => {
    if (event.pointerType === "touch") {
      // A palm, or whatever is laid beside the pen that draws.
      if (isPalm(event) || (editor.busy && pressed !== "touch")) return;
      // The first of the hand: one still held here was lifted where the board could not hear it.
      if (event.isPrimary) fingers.clear();
      fingers.set(event.pointerId, viewOf(event));
      looking = fingers.size > 1;
      // What the first finger began was the start of a look.
      if (looking) editor.cancel();
    } else if (fingers.size > 0) {
      // The hand laid before its pen: what it began is taken back, and it is heard no more.
      fingers.clear();
      looking = false;
      editor.cancel();
    }
    if (!isHeard(event)) return;
    pressed = event.pointerType;
    if (pressed === "pen" && editor.tool === "pencil") isPens = true;
    // A key whose end the system kept to itself would hold back every write after it.
    options.onHeld(false);
    // Handed on by a screen's page, the press leaves that page the keyboard.
    if (event.isTrusted) focusBoard(host);
    if (event.button > 1 || isSecondary(event)) return;
    // The wheel's button would scroll the page by itself.
    if (event.button === 1) event.preventDefault();
    options.onTaken();
    // Not one the browser is told of by a script: only a real pointer can be kept.
    if (event.isTrusted) host.setPointerCapture(event.pointerId);
    editor.press(pointerOf(event, event.button));
  });
  on("pointermove", (event) => {
    // Laid by its edge, a palm is as narrow as a finger at first.
    if (fingers.has(event.pointerId) && isPalm(event) && lift(event)) editor.cancel();
    const was = fingers.get(event.pointerId);
    if (was) {
      const now = viewOf(event);
      fingers.set(event.pointerId, now);
      const [still] = [...fingers].flatMap(([id, at]) => (id === event.pointerId ? [] : [at]));
      if (looking && still) pinch(was, now, still);
    }
    if (!isHeard(event)) return;
    const input = pointerOf(event);
    editor.move(input);
    const { x, y, zoom } = editor.camera;
    options.onPoint({ x: input.view.x / zoom + x, y: input.view.y / zoom + y });
  });
  on("pointerup", (event) => {
    if (lift(event)) editor.release(pointerOf(event, event.button));
  });
  on("pointercancel", (event) => {
    if (lift(event)) editor.cancel();
  });
  on("pointerleave", () => {
    editor.leave();
    options.onPoint(null);
  });
  on("contextmenu", (event) => {
    event.preventDefault();
    if (!options.mayWrite()) return;
    editor.cancel();
    // Asked by the keyboard, it is about what is selected already.
    if (event.button === 2 || event.ctrlKey) {
      editor.press(pointerOf(event, 2));
      editor.release(pointerOf(event, 2));
    }
    options.onMenu({ x: event.clientX, y: event.clientY });
  });
  /** Whether the Ctrl key itself is down, which two fingers that spread are told with, and press not. */
  let isCtrlDown = false;
  const keyed = (event: KeyboardEvent) => {
    isCtrlDown = event.ctrlKey;
  };
  window.addEventListener("keydown", keyed, { signal, capture: true });
  window.addEventListener("keyup", keyed, { signal, capture: true });
  window.addEventListener("blur", () => (isCtrlDown = false), { signal });
  on("wheel", (event) => {
    event.preventDefault();
    options.onTaken();
    const isInLines = event.deltaMode === WheelEvent.DOM_DELTA_LINE;
    const unit = isInLines ? LINE_PX : 1;
    const [dx, dy] = [event.deltaX * unit, event.deltaY * unit];
    const command = event.metaKey || event.ctrlKey;
    // A Mac smooths its own wheels, and tells no pinch by notches.
    const isNotch = !mac && (isInLines || Math.max(Math.abs(dx), Math.abs(dy)) >= NOTCH_PX);
    // Fingers are followed as they go; what a mouse's wheel tells by steps is smoothed here.
    const pinch = event.ctrlKey && (mac || !(isNotch || isCtrlDown));
    const isStep = !mac && !pinch && (isNotch || command);
    editor.wheel({
      ...pointerOf(event),
      dx,
      dy,
      pinch,
      command,
      glides: isStep && !matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
  });

  /** How far the fingers of the pinch under way had spread, 1 as they came down. */
  let spread = 1;
  /**
   * A trackpad's pinch as Safari tells it, by events of its own and never as a wheel: over the board,
   * and over what is laid on it. Under a finger, it is told by the pointers too.
   */
  const spreads = (event: Event) => {
    const { type, scale = 1 } = event as Event & { scale?: number };
    const was = type === "gesturestart" ? scale : spread;
    spread = scale;
    const pointer = pointerOf(event as MouseEvent);
    const { x, y } = pointer.view;
    const isOver = x >= 0 && y >= 0 && x <= editor.size.width && y <= editor.size.height;
    const isLeft = zoomedByBrowser() && scale < 1;
    if (!isOver || isLeft || !matchMedia("(pointer: fine)").matches) return;
    options.onTaken();
    editor.wheel({ ...pointer, dx: 0, dy: -SPREAD_PX * Math.log(scale / was), pinch: true });
    onInput();
  };
  window.addEventListener("gesturestart", spreads, { signal });
  window.addEventListener("gesturechange", spreads, { signal });

  const zoomBy = (by: number) => {
    const { width, height } = editor.size;
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, editor.camera.zoom * by));
    editor.look(zoomAt(editor.camera, { x: width / 2, y: height / 2 }, zoom));
  };
  /** The keys that look; whether it was one. */
  const looks = (event: KeyboardEvent): boolean => {
    const { command, shift } = heldOf(event);
    if (command && (event.key === "+" || event.key === "=")) zoomBy(ZOOM_STEP);
    else if (command && event.key === "-") zoomBy(1 / ZOOM_STEP);
    else if (command && event.key === "0") zoomBy(1 / editor.camera.zoom);
    else if (shift && !command && event.code === "Digit1") options.fit("page");
    else if (shift && !command && event.code === "Digit2") options.fit("selection");
    else return false;
    return true;
  };
  /** The page's history's keys; whether it was one. */
  const goesBack = (event: KeyboardEvent): boolean => {
    const chord = chordOf(event, mac);
    if (chord === "undo") options.undo();
    if (chord === "redo") options.redo();
    return chord !== null;
  };
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || event.isComposing || !isForBoard(host, event)) return;
      // A button laid on the board, a video's or the way out of a screen in use, is pressed by them.
      const isPress = event.key === " " || event.key === "Enter";
      if (isPress && event.target instanceof HTMLButtonElement) return;
      // With the focus nowhere, Tab goes to the page's first control, not through a thousand screens.
      if (event.key === "Tab" && isAround(host, event)) return;
      const mayWrite = options.mayWrite();
      if (looks(event) || (mayWrite && goesBack(event))) event.preventDefault();
      else if (mayWrite && editor.key(keyOf(event))) {
        event.preventDefault();
        options.onHeld(true);
      }
      onInput();
    },
    { signal },
  );
  // Heard wherever the focus went meanwhile: a key let go elsewhere is let go here.
  window.addEventListener(
    "keyup",
    (event) => {
      editor.keyUp(keyOf(event));
      // Any key: a Mac tells nothing of the one let go while ⌘ is down.
      options.onHeld(false);
      onInput();
    },
    { signal },
  );
  // Neither the space bar nor the button let go in another window is ever told here.
  window.addEventListener(
    "blur",
    () => {
      editor.keyUp({ key: " ", repeat: false, shift: false, alt: false, command: false });
      editor.cancel();
      options.onHeld(false);
      onInput();
    },
    { signal },
  );
  return () => {
    abort.abort();
    stopTools();
  };
}

const isPalm = ({ width, height }: PointerEvent) => Math.max(width, height) > PALM_PX;

/** Hears each press let go where it landed, whatever the tool makes of it. */
export function listenClicks(
  host: HTMLElement,
  signal: AbortSignal,
  tell: (event: PointerEvent) => void,
): void {
  let from: PointerEvent | null = null;
  host.addEventListener(
    "pointerdown",
    (event) => {
      // A second finger makes a look of what the first began.
      from = event.button === 0 && event.isPrimary ? event : null;
    },
    { signal, capture: true },
  );
  host.addEventListener(
    "pointerup",
    (event) => {
      if (from && Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) <= SLOP_PX)
        tell(event);
      from = null;
    },
    { signal, capture: true },
  );
}

/** A cursor as CSS writes it, the product's own (`cursors.css`), never the system's: a side's or a corner's by the way it goes, on a turned box too. */
export function cssOf(cursor: Cursor): string {
  switch (cursor.kind) {
    case "default":
      return "var(--cursor-arrow)";
    case "hand":
      return "var(--cursor-grab)";
    case "grabbing":
      return "var(--cursor-grabbing)";
    case "cross":
      return "var(--cursor-crosshair)";
    case "text":
      return "var(--cursor-text)";
    case "copy":
      return "var(--cursor-copy)";
    case "rotate":
      return ROTATE;
    case "resize": {
      const way = Math.round((cursor.angle * 4) / Math.PI);
      return RESIZES[((way % 4) + 4) % 4] ?? "var(--cursor-arrow)";
    }
  }
}

/** By eighths of a turn from the right, clockwise; the way back is the same. */
const RESIZES = [
  "var(--cursor-ew-resize)",
  "var(--cursor-nwse-resize)",
  "var(--cursor-ns-resize)",
  "var(--cursor-nesw-resize)",
];

/** CSS has no cursor for a turn: an arc and its two heads, white about black to be seen on both. */
const ROTATE = (() => {
  const arc = "M5 13a7 7 0 0 1 8-8M10 2.5 13 5l-2.5 3M2.5 10.5 5 13l3-2.5";
  const line = (color: string, width: number) =>
    `<path d="${arc}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18">${line("white", 4)}${line("black", 1.75)}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 9 9, grab`;
})();
