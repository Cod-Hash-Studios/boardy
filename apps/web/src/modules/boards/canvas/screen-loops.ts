import { type Bounds, middleOf, overlaps, type Point } from "@app/canvas/geometry/bounds";
import { type Camera, originOf, shownBounds, type ViewSize } from "@app/canvas/render/camera";
import { LIVE_TUNING } from "../engine/live-tuning";
import type { PageSnapshot, ScreenPlace } from "../engine/page-store";
import { picturesOf } from "./page-scene";

/** The loops that play at once. */
const MOST = 4;
/** Narrower on the display, in CSS pixels, a screen shows nothing of what moves in it. */
const LEAST_PX = 120;
/** One pixel of a loop covers this many of the display's at most: past it, its words blur beside the picture's. */
const COARSEST = 1.5;
/** Nothing moved for this long: the loops play again. */
const REST_MS = 200;
/** What `--duration-fast` takes. */
const FADE_MS = 160;

interface Loop {
  readonly box: HTMLDivElement;
  readonly video: HTMLVideoElement;
  readonly url: string;
  /** The drawing it was recorded beside. */
  readonly drawing: string | null;
  /** `open` once it can be seen; `leaving` while it gives way to the canvas's picture. */
  state: "loading" | "open" | "leaving";
}

/**
 * The loops of the page's animated screens (BRD-62), under the canvas as the live pages are: each
 * lies over its screen's picture, and shows through the hole the canvas opens once both are there.
 * Those nearest the centre play, while nothing on the board moves.
 */
export class ScreenLoops {
  readonly #root = document.createElement("div");
  readonly #world = document.createElement("div");
  readonly #onOpen: () => void;
  readonly #calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  readonly #loops = new Map<string, Loop>();
  /** What the canvas covers again as of its next frame. */
  readonly #gone = new Set<HTMLElement>();
  /** The addresses no loop could be played from. */
  readonly #refused = new Set<string>();
  #screens: PageSnapshot["screens"] = new Map();
  #hasClips = false;
  /** The screens whose live page shows. */
  #pages: ReadonlySet<string> = new Set();
  #view: { readonly camera: Camera; readonly size: ViewSize } | null = null;
  #isHeld = false;
  #isAllowed = true;
  #rest: ReturnType<typeof setTimeout> | undefined;

  /** `onOpen` is told that `open` changed. */
  constructor(host: HTMLElement, onOpen: () => void) {
    this.#onOpen = onOpen;
    this.#root.dataset.boardLayer = "loops";
    this.#root.ariaHidden = "true";
    this.#root.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none";
    this.#world.style.cssText =
      "position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0";
    this.#root.append(this.#world);
    host.prepend(this.#root);
    this.#calm.addEventListener("change", this.#stir);
  }

  /** The screens whose loop shows, for the canvas to open over. */
  get open(): ReadonlySet<string> {
    return new Set([...this.#loops].flatMap(([id, { state }]) => (state === "loading" ? [] : id)));
  }

  update(screens: PageSnapshot["screens"]): void {
    if (screens === this.#screens) return;
    this.#screens = screens;
    this.#hasClips = [...screens.values()].some(({ clip }) => clip);
    for (const [id, loop] of this.#loops) {
      const screen = screens.get(id);
      // Under another, its box would show through that one's hole.
      if (!screen || this.#isLapped(screen)) this.#close(id, loop);
      else if (screen.previewVersion === loop.drawing) place(loop.box, screen);
      else this.#leave(id, loop);
    }
    this.#stir();
  }

  /** The screens whose live page shows now: it moves by itself. */
  setPages(ids: ReadonlySet<string>): void {
    this.#pages = ids;
    for (const [id, { box }] of this.#loops)
      if (ids.has(id)) {
        box.remove();
        this.#loops.delete(id);
      }
    this.#stir();
  }

  /** In the frame the canvas is drawn in: the loops move with it. */
  follow(camera: Camera, size: ViewSize): void {
    for (const box of this.#gone) box.remove();
    this.#gone.clear();
    const was = this.#view;
    if (was && was.camera === camera && was.size === size) return;
    this.#view = { camera, size };
    const { x, y } = originOf(camera, size);
    this.#world.style.transform = `translate(${x}px,${y}px) scale(${camera.zoom})`;
    this.#stir();
  }

  /** Whether a hand is at something on the board: no loop plays meanwhile. */
  hold(isHeld: boolean): void {
    this.#isHeld = isHeld;
    this.#stir();
  }

  /** Whether they play at all, as the person chose. */
  allow(isAllowed: boolean): void {
    this.#isAllowed = isAllowed;
    this.#stir();
  }

  close(): void {
    clearTimeout(this.#rest);
    this.#calm.removeEventListener("change", this.#stir);
    this.#root.remove();
    this.#loops.clear();
  }

  /** Something moves: each loop stops where it is, and goes on once all is at rest. */
  readonly #stir = (): void => {
    clearTimeout(this.#rest);
    if (!this.#hasClips && this.#loops.size === 0) return;
    for (const { video } of this.#loops.values()) video.pause();
    if (!this.#isHeld) this.#rest = setTimeout(() => this.#settle(), REST_MS);
  };

  #settle(): void {
    const chosen = new Map(this.#chosen().map((screen) => [screen.id, screen]));
    for (const [id, loop] of this.#loops) if (!chosen.has(id)) this.#leave(id, loop);
    for (const screen of chosen.values()) {
      const loop = this.#loops.get(screen.id) ?? this.#lay(screen);
      if (loop && loop.state !== "leaving") this.#play(screen.id, loop);
    }
  }

  #chosen(): ScreenPlace[] {
    if (!this.#view || !this.#isAllowed || this.#calm.matches) return [];
    const { camera, size } = this.#view;
    const seen = shownBounds(camera, size);
    const middle = middleOf(seen);
    return [...this.#screens.values()]
      .flatMap((screen) => {
        const { clip, previewUrl, stillUrl, x, y, w, h } = screen;
        if (!clip || !previewUrl || this.#refused.has(clip.url) || this.#pages.has(screen.id))
          return [];
        const width = w * camera.zoom;
        // Close up, its page is laid live, but for one sized by its viewport.
        if (width < LEAST_PX || (!stillUrl && width >= LIVE_TUNING.livePx)) return [];
        if ((camera.zoom * size.dpr) / clip.scale > COARSEST) return [];
        const moving = { x, y, w, h: Math.min(h, clip.h) };
        return overlaps(moving, seen) ? [{ screen, away: awayFrom(moving, middle) }] : [];
      })
      .sort((a, b) => a.away - b.away)
      .filter(({ screen }) => !this.#isLapped(screen))
      .slice(0, MOST)
      .map(({ screen }) => screen);
  }

  /** Whether it overlaps another: what lies under the canvas knows nothing of the pile. */
  #isLapped(screen: ScreenPlace): boolean {
    for (const other of this.#screens.values())
      if (other !== screen && overlaps(other, screen)) return true;
    return false;
  }

  #lay(screen: ScreenPlace): Loop | null {
    const { id, clip, w, previewVersion: drawing } = screen;
    if (!clip || !this.#view) return null;
    const { camera, size } = this.#view;
    const pictures = picturesOf(screen);
    const wanted = w * camera.zoom * size.dpr;
    const picture = pictures.find(({ width }) => width >= wanted) ?? pictures.at(-1);
    if (!picture) return null;
    const box = document.createElement("div");
    box.dataset.loop = id;
    box.style.cssText = "position:absolute;overflow:hidden";
    place(box, screen);
    const image = document.createElement("img");
    image.alt = "";
    image.style.cssText = "display:block;width:100%;height:100%";
    const video = document.createElement("video");
    Object.assign(video, { muted: true, loop: true, playsInline: true, preload: "auto" });
    video.style.cssText =
      "position:absolute;left:0;top:0;max-width:none;opacity:0;transition:opacity var(--duration-fast) var(--ease-out)";
    const loop: Loop = { box, video, url: clip.url, drawing, state: "loading" };
    // At its own scale: its colours are kept two pixels by two, so it may lack its last row.
    video.addEventListener("loadedmetadata", () => {
      video.style.width = `${video.videoWidth / clip.scale}px`;
      video.style.height = `${video.videoHeight / clip.scale}px`;
    });
    const refuse = () => this.#refuse(id, loop);
    image.addEventListener("error", refuse);
    video.addEventListener("error", refuse);
    const awaited = new Set(["load", "playing"]);
    const came = ({ type }: Event) => {
      awaited.delete(type);
      if (awaited.size > 0 || loop.state !== "loading" || this.#loops.get(id) !== loop) return;
      loop.state = "open";
      video.style.opacity = "1";
      this.#onOpen();
    };
    image.addEventListener("load", came);
    video.addEventListener("playing", came);
    image.src = picture.url;
    video.src = clip.url;
    box.append(image, video);
    this.#world.append(box);
    this.#loops.set(id, loop);
    return loop;
  }

  #play(id: string, loop: Loop): void {
    loop.video.play().catch((error: unknown) => {
      // Stopped as it was starting is no refusal; a browser that saves its battery refuses them all.
      if (!(error instanceof DOMException && error.name === "AbortError")) this.#refuse(id, loop);
    });
  }

  /** It cannot be played: its screen keeps its picture. */
  #refuse(id: string, loop: Loop): void {
    this.#refused.add(loop.url);
    if (this.#loops.get(id) === loop) this.#leave(id, loop);
  }

  /** Gives way to its picture, then to the canvas's. */
  #leave(id: string, loop: Loop): void {
    if (loop.state === "leaving") return;
    if (loop.state === "loading") {
      loop.box.remove();
      this.#loops.delete(id);
      return;
    }
    loop.state = "leaving";
    loop.video.style.opacity = "0";
    setTimeout(() => {
      if (this.#loops.get(id) !== loop) return;
      this.#close(id, loop);
      this.#stir();
    }, FADE_MS);
  }

  /** Its box stays under the hole until the canvas has closed it. */
  #close(id: string, { box, state }: Loop): void {
    this.#loops.delete(id);
    if (state === "loading") box.remove();
    else {
      this.#gone.add(box);
      this.#onOpen();
    }
  }
}

function place(box: HTMLElement, { x, y, w, h }: Bounds): void {
  Object.assign(box.style, {
    left: `${x}px`,
    top: `${y}px`,
    width: `${w}px`,
    height: `${h}px`,
  });
}

/** From a point to the nearest of a box. */
const awayFrom = ({ x, y, w, h }: Bounds, point: Point) =>
  Math.hypot(Math.max(x - point.x, 0, point.x - x - w), Math.max(y - point.y, 0, point.y - y - h));
