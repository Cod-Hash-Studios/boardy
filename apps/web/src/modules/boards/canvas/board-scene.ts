import type { Bounds } from "@app/canvas/geometry/bounds";
import { BoardRenderer } from "@app/canvas/render/board-renderer";
import type { Camera, ViewSize } from "@app/canvas/render/camera";
import { svgOf } from "@app/canvas/render/drawing-svg";
import type { Interaction } from "@app/canvas/render/interaction";
import { PictureSource } from "@app/canvas/render/picture-source";
import type { Ruler } from "@app/canvas/render/ruler";
import type { SoonRequest } from "@app/canvas/render/tile-cutter";
import { fitView } from "../engine/fit";
import type { PageSnapshot, ScreenPlace } from "../engine/page-store";
import type { VideoLabels } from "../engine/video-layer";
import { BoardVideos } from "./board-videos";
import type { AheadMessage } from "./kept-copies";
import { LiveScreens, type LiveScreensOptions } from "./live-screens";
import { areaOf, pictureAreaOf } from "./page-area";
import { PageDrawings } from "./page-drawings";
import { ranksOf } from "./page-ranks";
import { PageScene } from "./page-scene";
import { ScreenLoops } from "./screen-loops";
import { SignedPictures } from "./signed-pictures";
import { cssOf, FACES, readTheme, type Theme } from "./theme";

/** The view rests once no gesture moved it for this long. */
const REST_MS = 120;
/** And its pictures are read ahead once it rested this long: a pause inside a gesture is no rest. */
const AHEAD_MS = 480;
/** An image copied as SVG is twice its size on the board, sharp on any display, up to this side. */
const COPIED_SCALE = 2;
const COPIED_SIDE = 1920;

export interface BoardSceneOptions {
  readonly page: PageSnapshot;
  /** Where the page was left; none opens it whole. */
  readonly camera: Camera | null;
  /** The worker the images are cut in, this scene's from now on. */
  readonly worker: Worker;
  /** What is said and done in the screens' live pages. */
  readonly live?: LiveScreensOptions;
  /** What a video's controls say; with none, its first frame alone is shown. */
  readonly video?: VideoLabels;
  /** Asked for a frame, one that calls `draw()`, by whoever already has a clock. */
  readonly onNeedsFrame?: () => void;
  /** Told each time the board is drawn, for what is laid over it. */
  readonly onDrawn?: () => void;
  /** Told where the view is as it comes to rest. */
  readonly onCamera?: (camera: Camera) => void;
  /** No GPU is to be had any more: the board stays blank until it is opened again. */
  readonly onFailed?: (error: unknown) => void;
  /** The browser gives no graphics card: the board is all there, and slow. */
  readonly onNoGpu?: () => void;
}

/** A page of a board as it is given: drawn by `@app/canvas`, its close screens live. */
export class BoardScene {
  readonly #host: HTMLElement;
  readonly #options: BoardSceneOptions;
  readonly #board: BoardRenderer;
  readonly #pictures: SignedPictures;
  readonly #live: LiveScreens;
  readonly #loops: ScreenLoops;
  readonly #videos: BoardVideos | null;
  /** What the canvas was told of the page. */
  readonly #scene = new PageScene();
  readonly #drawings = new PageDrawings();
  readonly #resized: ResizeObserver;
  /** The screens whose live page shows. */
  #pages: ReadonlySet<string> = new Set();
  #page: PageSnapshot;
  #ranks: ReadonlyMap<string, number> | undefined;
  #theme: Theme;
  #size: ViewSize;
  #rest: ReturnType<typeof setTimeout> | undefined;
  #aheadTimer: ReturnType<typeof setTimeout> | undefined;
  /** The image the worker was told to decode ahead of the zoom under way. */
  #closing: string | null = null;
  /** Whether the worker was given screens to read. */
  #isAhead = false;

  /** Fails when nothing the browser gives can draw it. */
  static async open(host: HTMLElement, options: BoardSceneOptions): Promise<BoardScene> {
    const theme = readTheme(host);
    // Titles are drawn once in the font there is: it is there first. A face of the stack this
    // machine lacks (Next's fallback is its own Arial) refuses at once: the others are waited for.
    await document.fonts
      .load(`600 12px ${theme.look.fontFamily}`)
      .catch(() => document.fonts.ready);
    const size = sizeOf(host);
    const pictures = new SignedPictures(new PictureSource(options.worker));
    let scene: BoardScene | null = null;
    const board = await BoardRenderer.open(host, {
      look: theme.look,
      faces: FACES,
      size,
      source: pictures,
      onNeedsFrame: options.onNeedsFrame,
      onDrawn: () => scene?.follow(),
      onFailed: options.onFailed,
      onNoGpu: options.onNoGpu,
    });
    scene = new BoardScene(host, options, { board, pictures, theme, size });
    return scene;
  }

  private constructor(
    host: HTMLElement,
    options: BoardSceneOptions,
    made: { board: BoardRenderer; pictures: SignedPictures; theme: Theme; size: ViewSize },
  ) {
    this.#host = host;
    this.#options = options;
    this.#board = made.board;
    this.#pictures = made.pictures;
    this.#theme = made.theme;
    this.#size = made.size;
    this.#page = options.page;
    const open = () => this.#board.setLive([...this.#pages, ...this.#loops.open]);
    this.#loops = new ScreenLoops(host, open);
    this.#live = new LiveScreens(host, options.live ?? {}, {
      onOpen: (ids) => {
        this.#pages = ids;
        this.#loops.setPages(ids);
        open();
      },
      onMark: () => this.#draw(),
    });
    this.#videos = options.video ? new BoardVideos(host, options.video) : null;
    this.#resized = new ResizeObserver(() => this.#resize());
    this.#resized.observe(host);
    document.addEventListener("visibilitychange", this.#aheadAgain);
    this.look(options.camera ?? wholeOf(options.page, this.#size));
    this.show(options.page);
  }

  /** Where the board is looked at from. */
  get camera(): Camera {
    return this.#board.camera;
  }

  /** The screens' live pages. */
  get live(): LiveScreens {
    return this.#live;
  }

  /** The view, in CSS pixels. */
  get size(): ViewSize {
    return this.#size;
  }

  /** What an object with no colour of its own is drawn in, as CSS. */
  get ink(): string {
    return cssOf(this.#theme.ink);
  }

  /** What the images hold and wait for, for a bench's figures. */
  get images(): BoardRenderer["images"] {
    return this.#board.images;
  }

  /**
   * The page as it is now: what changed of it is handed to the canvas, and nothing else. `ranks` is
   * the pile it is drawn in, for who holds it already.
   */
  show(page: PageSnapshot, ranks?: ReadonlyMap<string, number>): void {
    if (page.screens !== this.#page.screens) this.#aheadAgain();
    this.#page = page;
    this.#ranks = ranks;
    this.#pictures.page = page;
    this.#draw();
    this.#live.update(page.screens);
    this.#loops.update(page.screens);
    this.#videos?.update(page.nodes);
  }

  /** The theme changed: the colours are read again. */
  repaint(): void {
    this.#theme = readTheme(this.#host);
    this.#board
      .setLook(this.#theme.look)
      .catch((error: unknown) => this.#options.onFailed?.(error));
    this.#draw();
  }

  /** What a hand is at, over the board. */
  interact(interaction: Interaction): void {
    this.#board.setInteraction(interaction);
  }

  /** Whether a hand is at something: what plays by itself and what is laid under the canvas wait. */
  hold(isHeld: boolean): void {
    this.#live.hold(isHeld);
    this.#loops.hold(isHeld);
  }

  /** Whether the animated screens' loops play. */
  setLoops(on: boolean): void {
    this.#loops.allow(on);
  }

  /** The object whose words are typed over the board: they are not drawn on it. */
  setTyped(id: string | null): void {
    this.#board.setTyped(id);
  }

  isWritten(id: string): boolean {
    return this.#board.isWritten(id);
  }

  /** The address the words of an object lead to at a point of the board. */
  linkAt(id: string, point: { readonly x: number; readonly y: number }): string | null {
    return this.#board.linkAt(id, point);
  }

  /** What an object's words are drawn in, as CSS. */
  wordsInkOf(id: string): string {
    return cssOf(this.#drawings.wordsInkOf(id));
  }

  /** Whose name is at a point of the view. */
  nameAt(point: { readonly x: number; readonly y: number }): string | null {
    return this.#board.nameAt(point);
  }

  /** How a zone's or a section's name is written, and where in the view, unless it is not. */
  nameOf(id: string): { place: Bounds | null; fill: string; ink: string } | null {
    const frame = this.#scene.frameOf(id);
    if (!frame) return null;
    return { place: this.#board.nameOf(id), fill: cssOf(frame.pill), ink: cssOf(frame.pillInk) };
  }

  /** Draws now, for a caller already inside a frame. */
  draw(): void {
    this.#board.draw();
  }

  setGround(ground: Parameters<BoardRenderer["setGround"]>[0]): void {
    this.#board.setGround(ground);
  }

  /** The page whole, as it is drawn (PRJ-08), at most `side` pixels a side; `null` for an empty one. */
  async capture(side: number): Promise<HTMLCanvasElement | null> {
    const area = pictureAreaOf(this.#page);
    return area && this.#board.picture(area, side);
  }

  /** These as they are drawn, as one SVG, a screen by its image; `null` where nothing is. */
  async svgOf(ids: Iterable<string>, ruler: Ruler): Promise<string | null> {
    const all = [...ids];
    const frames = all.flatMap((id) => this.#scene.frameOf(id) ?? []);
    const screens = all.flatMap((id) => this.#scene.screenOf(id) ?? []);
    const drawings = all.flatMap((id) => this.#drawings.drawingOf(id) ?? []);
    const images = new Map<string, string>();
    // One after the other: a section may hold hundreds.
    for (const screen of screens) await this.#readInto(images, screen, "image/jpeg");
    for (const { object } of drawings)
      if (object.kind === "image") await this.#readInto(images, object, "image/png");
    return svgOf({ frames, screens, drawings, images }, FACES, ruler);
  }

  async #readInto(
    images: Map<string, string>,
    { id, x, y, w, h }: Bounds & { readonly id: string },
    type: "image/jpeg" | "image/png",
  ): Promise<void> {
    const scale = Math.min(COPIED_SCALE, COPIED_SIDE / Math.max(w, h));
    const [width, height] = [w, h].map((side) => Math.max(1, Math.round(side * scale)));
    if (!width || !height) return;
    const image = await this.#pictures.load({
      still: { id, version: "", pictures: [], x, y, w, h },
      part: { x: 0, y: 0, w: 1, h: 1 },
      width,
      height,
      imageWidth: width,
    });
    if (!image) return;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(image, 0, 0);
    image.close();
    images.set(id, canvas.toDataURL(type, 0.9));
  }

  look(camera: Camera): void {
    const picture = this.#pictures.closingOn(this.#board.camera, camera, this.#size.dpr);
    if (picture && picture.url !== this.#closing) {
      this.#closing = picture.url;
      this.#options.worker.postMessage({ soon: picture } satisfies SoonRequest);
    }
    this.#board.setCamera(camera);
    this.#restSoon();
  }

  close(): void {
    clearTimeout(this.#rest);
    clearTimeout(this.#aheadTimer);
    document.removeEventListener("visibilitychange", this.#aheadAgain);
    this.#resized.disconnect();
    this.#live.close();
    this.#loops.close();
    this.#videos?.close();
    // The page's picture may be under way, asked for as the person leaves.
    void this.#board.close().finally(() => this.#options.worker.terminate());
  }

  #draw(): void {
    const ranks = this.#ranks ?? ranksOf(this.#page);
    const page = this.#page;
    const { tints, ink } = this.#theme;
    const titleOf = (screen: ScreenPlace) => this.#live.titleOf(screen);
    const { frames, screens, removed } = this.#scene.changesTo(page, ranks, tints, titleOf);
    const drawings = this.#drawings.changesTo(page, ranks, ink);
    removed.push(...drawings.removed);
    if (removed.length > 0) this.#board.remove(removed);
    if (frames.length > 0) this.#board.putFrames(frames);
    if (screens.length > 0) this.#board.putScreens(screens);
    if (drawings.put.length > 0) this.#board.putDrawings(drawings.put);
  }

  /** In the frame the canvas is drawn in: what stands under it moves with it. */
  private follow(): void {
    this.#live.follow(this.#board.camera, this.#size);
    this.#loops.follow(this.#board.camera, this.#size);
    this.#videos?.follow(this.#board.camera, this.#size);
    this.#options.onDrawn?.();
  }

  #restSoon(): void {
    clearTimeout(this.#rest);
    this.#stopAhead();
    this.#rest = setTimeout(() => {
      this.#closing = null;
      this.#options.onCamera?.(this.#board.camera);
      this.#aheadAgain();
    }, REST_MS);
  }

  /** What is read ahead gives way to a view that moves, a page that changes and another tab. */
  readonly #aheadAgain = (): void => {
    this.#stopAhead();
    if (document.visibilityState === "visible")
      this.#aheadTimer = setTimeout(() => this.#readAhead(), AHEAD_MS);
  };

  #stopAhead(): void {
    clearTimeout(this.#aheadTimer);
    if (this.#isAhead) this.#tellAhead([]);
  }

  #readAhead(): void {
    const { x, y, zoom } = this.#board.camera;
    const { width, height } = this.#size;
    const middle = { x: x + width / zoom / 2, y: y + height / zoom / 2 };
    this.#tellAhead(this.#pictures.aheadOf(middle));
  }

  #tellAhead(ahead: AheadMessage["ahead"]): void {
    this.#isAhead = ahead.length > 0;
    this.#options.worker.postMessage({ ahead } satisfies AheadMessage);
  }

  #resize(): void {
    const size = sizeOf(this.#host);
    const { width, height, dpr } = this.#size;
    if (size.width === width && size.height === height && size.dpr === dpr) return;
    this.#size = size;
    this.#board.resize(size).catch((error: unknown) => this.#options.onFailed?.(error));
    this.#restSoon();
  }
}

const sizeOf = (host: HTMLElement): ViewSize => ({
  width: Math.max(1, host.clientWidth),
  height: Math.max(1, host.clientHeight),
  dpr: globalThis.devicePixelRatio || 1,
});

/** The camera that shows a whole page. */
export function wholeOf(page: PageSnapshot, size: ViewSize): Camera {
  const area = areaOf(page);
  return area ? fitView(area, size) : { x: 0, y: 0, zoom: 1 };
}
