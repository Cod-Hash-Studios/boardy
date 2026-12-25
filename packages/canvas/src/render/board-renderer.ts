import { Container, Rectangle } from "pixi.js";
import type { Bounds, Point } from "../geometry/bounds";
import { type Camera, originOf, type ViewSize } from "./camera";
import { DrawingLayer } from "./drawing-layer";
import { destroyDrawn } from "./drawn-texture";
import { FrameLayer } from "./frame-layer";
import { BACKENDS, type Backend, type Gpu, openGpu } from "./gpu";
import { type Ground, GroundLayer } from "./ground-layer";
import { AT_REST, type Interaction, type Peer } from "./interaction";
import { InteractionLayer } from "./interaction-layer";
import { Lettering } from "./lettering";
import { Pile } from "./pile";
import type { Drawing, Faces, Frame, Look, Screen } from "./scene";
import { Shade } from "./shade";
import { StillLayer } from "./still-layer";
import { BYTES_PER_SHEET, DEFAULT_MEMORY, type TileSource } from "./tile-store";
import { TitleLayer } from "./title-layer";

/** A second loss within this long of the last one is the backend's fault: the next one is tried. */
const LOSS_WINDOW_MS = 60_000;
/** What a picture of the board may hold of its images: two sheets, for it is drawn small. */
const PICTURE_MEMORY = 2 * BYTES_PER_SHEET;
/** How long its images are waited for, and how often one that never comes is looked for. */
const PICTURE_MS = 10_000;
const PICTURE_LOOK_MS = 250;

export interface BoardRendererOptions {
  readonly look: Look;
  readonly size: ViewSize;
  /** The faces the drawings' words are written in. */
  readonly faces: Faces;
  /** Where the images and the words come from, as tiles; it outlives a lost GPU, and is the caller's to stop. */
  readonly source: TileSource;
  /** The graphics memory the screens' images may take, in bytes. */
  readonly memory?: number;
  /** The backends to try, in order; `BACKENDS` unless a bench or a test asks for one. */
  readonly order?: readonly Backend[];
  /** Told each time the board is drawn, with the main thread's time it took, in milliseconds. */
  readonly onDrawn?: (ms: number) => void;
  /** Asked for a frame, one that calls `draw()`; with none, the renderer draws in a frame of its own. */
  readonly onNeedsFrame?: () => void;
  /** Told when no backend starts again after a loss: the board stays blank until it is reopened. */
  readonly onFailed?: (error: unknown) => void;
  /** Told as it begins to draw with no graphics card: as it opens, or once the browser took it back. */
  readonly onNoGpu?: () => void;
}

/** What is rebuilt whole on each GPU opened. */
interface Stage {
  readonly gpu: Gpu;
  readonly root: Container;
  readonly ground: GroundLayer;
  /**
   * What is drawn in the board's own pixels, moved and scaled by the camera: one pile, each frame,
   * screen and drawing at its order, so that any of them lies over any other.
   */
  readonly pile: Pile;
  readonly shade: Shade;
  readonly frames: FrameLayer;
  readonly stills: StillLayer;
  readonly drawings: DrawingLayer;
  readonly lettering: Lettering;
  readonly titles: TitleLayer;
  readonly interaction: InteractionLayer;
}

/**
 * Draws the board. It decides nothing: it is told what is on the board and where it is looked at
 * from, keeps that, and draws it once per frame at most, only when something changed.
 *
 * A lost GPU, a theme's new font and a screen of another density all take the one road the first
 * opening takes: a new stage from what is kept, on a new canvas, the page never reloaded.
 */
export class BoardRenderer {
  readonly #host: HTMLElement;
  readonly #options: BoardRendererOptions;
  readonly #frames = new Map<string, Frame>();
  readonly #screens = new Map<string, Screen>();
  readonly #drawings = new Map<string, Drawing>();
  #live: ReadonlySet<string> = new Set();
  #typed: string | null = null;
  #interaction: Interaction = AT_REST;
  #peers: readonly Peer[] = [];
  #ground: Ground = "plain";
  /** The picture being taken: the GPU is let go of after it. */
  #picturing: Promise<HTMLCanvasElement | null> | null = null;
  #order: readonly Backend[];
  #look: Look;
  #size: ViewSize;
  #camera: Camera = { x: 0, y: 0, zoom: 1 };
  #stage: Stage | null = null;
  #lostAt = Number.NEGATIVE_INFINITY;
  /** The opening under way: one that ends after another began is closed unseen. */
  #opening = 0;
  #scheduled = 0;
  #closed = false;

  private constructor(host: HTMLElement, options: BoardRendererOptions) {
    this.#host = host;
    this.#options = options;
    this.#order = options.order ?? BACKENDS;
    this.#look = options.look;
    this.#size = options.size;
    this.#paintGround();
  }

  /** Fails when no backend starts. */
  static async open(host: HTMLElement, options: BoardRendererOptions): Promise<BoardRenderer> {
    const board = new BoardRenderer(host, options);
    await board.#open();
    return board;
  }

  /** The backend drawing now; `null` between a loss and the stage that follows it. */
  get backend(): Backend | null {
    return this.#stage?.gpu.backend ?? null;
  }

  /** What the screens' images hold and wait for, for a bench or a page's own figures. */
  get images(): { memory: number; pending: number; full: boolean; blurred: number } {
    const stills = this.#stage?.stills;
    if (!stills) return { memory: 0, pending: 0, full: false, blurred: 0 };
    const { memory, pending, full } = stills.store;
    return { memory, pending, full, blurred: stills.blurred };
  }

  get camera(): Camera {
    return this.#camera;
  }

  setCamera(camera: Camera): void {
    this.#camera = camera;
    this.#schedule();
  }

  putFrames(frames: Iterable<Frame>): void {
    for (const frame of frames) {
      this.#frames.set(frame.id, frame);
      if (this.#stage) putFrame(this.#stage, frame);
    }
    this.#schedule();
  }

  putScreens(screens: Iterable<Screen>): void {
    for (const screen of screens) {
      this.#screens.set(screen.id, screen);
      if (this.#stage) putScreen(this.#stage, screen);
    }
    this.#schedule();
  }

  putDrawings(drawings: Iterable<Drawing>): void {
    for (const drawing of drawings) {
      this.#drawings.set(drawing.object.id, drawing);
      this.#stage?.drawings.put(drawing);
    }
    this.#schedule();
  }

  remove(ids: Iterable<string>): void {
    for (const id of ids) {
      this.#frames.delete(id);
      this.#screens.delete(id);
      this.#drawings.delete(id);
      this.#stage?.frames.remove(id);
      this.#stage?.stills.remove(id);
      this.#stage?.drawings.remove(id);
      this.#stage?.titles.remove(id);
    }
    this.#schedule();
  }

  /**
   * The screens whose live page is there to be seen: the board opens over each, but where another
   * screen lies on it. The pages are the caller's, between the host and the canvas, laid from
   * `originOf()` in the frame `onDrawn` tells of.
   */
  setLive(ids: Iterable<string>): void {
    this.#live = new Set(ids);
    this.#stage?.stills.setLive(this.#live);
    this.#schedule();
  }

  /** The object whose words are being typed: its line opens for them, and the caller writes them. */
  setTyped(id: string | null): void {
    this.#typed = id;
    this.#stage?.drawings.setTyped(id);
    this.#schedule();
  }

  /** Whether an object's words are drawn as they now are: who wrote them over the board can leave. */
  isWritten(id: string): boolean {
    return this.#stage?.drawings.isWritten(id) ?? false;
  }

  /** The address the words of an object lead to at a point of the board. */
  linkAt(id: string, point: Point): string | null {
    return this.#stage?.drawings.linkAt(id, point) ?? null;
  }

  setInteraction(interaction: Interaction): void {
    this.#interaction = interaction;
    this.#stage?.interaction.setInteraction(interaction);
    this.#schedule();
  }

  /** Everyone else on the page, whole each time: one who is not named has left. */
  setPeers(peers: readonly Peer[]): void {
    this.#peers = peers;
    this.#stage?.interaction.setPeers(peers);
    this.#schedule();
  }

  setGround(ground: Ground): void {
    this.#ground = ground;
    this.#stage?.ground.setGround(ground);
    this.#schedule();
  }

  async setLook(look: Look): Promise<void> {
    const sameFont = look.fontFamily === this.#look.fontFamily;
    this.#look = look;
    this.#paintGround();
    if (!sameFont) return this.#open();
    if (this.#stage) {
      this.#stage.ground.setInk(look.screenTitle);
      this.#stage.titles.setInks(look);
      this.#stage.stills.setBlank(look.blank);
      this.#stage.interaction.setLook(look);
    }
    this.#schedule();
  }

  async resize(size: ViewSize): Promise<void> {
    const sameDensity = size.dpr === this.#size.dpr;
    this.#size = size;
    if (!sameDensity) return this.#open();
    this.#stage?.gpu.renderer.resize(size.width, size.height);
    // In this frame: a canvas resized is blank until drawn.
    this.draw();
  }

  /** Whose name, a zone's, a section's or a screen's, is at a point of the view. */
  nameAt(point: { readonly x: number; readonly y: number }): string | null {
    return this.#stage?.titles.nameAt(point) ?? null;
  }

  /** Where a name is written in the view; `null` for one that is not. */
  nameOf(id: string): Bounds | null {
    return this.#stage?.titles.placeOf(id) ?? null;
  }

  /** Draws now, for a caller already inside a frame; what was scheduled is then done. */
  draw(): void {
    cancelAnimationFrame(this.#scheduled);
    this.#scheduled = 0;
    const stage = this.#stage;
    if (!stage || this.#closed) return;
    const start = performance.now();
    placeStage(stage, this.#camera, this.#size);
    stage.gpu.renderer.render(stage.root);
    this.#options.onDrawn?.(performance.now() - start);
  }

  /**
   * A part of the board as it is drawn, at most `side` pixels a side and never larger than it is:
   * its images, no live page, nothing of what hands are at, no dots. Drawn aside on the same GPU,
   * so that the view keeps its images. One at a time: asked again meanwhile, the answer is that
   * one's. `null` when the GPU is lost, or an image is too long to come.
   */
  picture(area: Bounds, side: number): Promise<HTMLCanvasElement | null> {
    this.#picturing ??= this.#picture(area, side).finally(() => {
      this.#picturing = null;
    });
    return this.#picturing;
  }

  /** Off the page at once; done with the source once the picture being taken is. */
  async close(): Promise<void> {
    this.#closed = true;
    this.#opening++;
    cancelAnimationFrame(this.#scheduled);
    this.#stage?.gpu.canvas.remove();
    if (this.#picturing) await this.#picturing.catch(() => null);
    this.#dismantle();
  }

  async #picture(area: Bounds, side: number): Promise<HTMLCanvasElement | null> {
    const gpu = this.#stage?.gpu;
    if (!gpu || this.#closed) return null;
    const zoom = Math.min(1, side / Math.max(area.w, area.h));
    const camera: Camera = { x: area.x, y: area.y, zoom };
    const size: ViewSize = {
      width: Math.ceil(area.w * zoom),
      height: Math.ceil(area.h * zoom),
      dpr: 1,
    };
    const { background } = this.#look;
    let isAsked = false;
    let look = () => {};
    const stage = this.#build(gpu, {
      dpr: size.dpr,
      memory: PICTURE_MEMORY,
      onNeedsFrame: () => {
        isAsked = true;
        look();
      },
    });
    try {
      const until = performance.now() + PICTURE_MS;
      for (;;) {
        isAsked = false;
        placeStage(stage, camera, size);
        if (!isAsked && stage.stills.store.pending === 0) break;
        if (performance.now() > until) return null;
        // Never a frame: the page may be hidden, and has none then.
        await new Promise<void>((resolve) => {
          look = resolve;
          setTimeout(resolve, isAsked ? 0 : PICTURE_LOOK_MS);
        });
        if (this.#stage?.gpu !== gpu) return null;
      }
      const drawn = gpu.renderer.extract.canvas({
        target: stage.root,
        frame: new Rectangle(0, 0, size.width, size.height),
        resolution: 1,
        clearColor: background,
      });
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const ink = canvas.getContext("2d");
      if (!ink) return null;
      ink.drawImage(drawn as HTMLCanvasElement, 0, 0);
      return canvas;
    } finally {
      destroyStage(stage);
    }
  }

  #schedule(): void {
    const { onNeedsFrame } = this.#options;
    if (onNeedsFrame) onNeedsFrame();
    else if (!this.#scheduled && this.#stage && !this.#closed)
      this.#scheduled = requestAnimationFrame(() => this.draw());
  }

  async #open(): Promise<void> {
    const opening = ++this.#opening;
    const gpu = await openGpu(this.#order, this.#size, () => this.#recover());
    if (opening !== this.#opening) return gpu.close();
    // The size may have changed while the GPU opened.
    gpu.renderer.resize(this.#size.width, this.#size.height);
    this.#dismantle();
    const stage = this.#build(gpu, {
      dpr: this.#size.dpr,
      memory: this.#options.memory ?? DEFAULT_MEMORY,
      onNeedsFrame: () => this.#schedule(),
    });
    stage.drawings.setTyped(this.#typed);
    stage.stills.setLive(this.#live);
    stage.interaction.setInteraction(this.#interaction);
    stage.interaction.setPeers(this.#peers);
    stage.ground.setGround(this.#ground);
    this.#stage = stage;
    this.draw();
    this.#host.append(gpu.canvas);
    if (gpu.backend === "canvas") this.#options.onNoGpu?.();
  }

  /** All the board holds, on that GPU. */
  #build(
    gpu: Gpu,
    { dpr, memory, onNeedsFrame }: { dpr: number; memory: number; onNeedsFrame: () => void },
  ): Stage {
    const lettering = new Lettering(this.#look.fontFamily, dpr);
    const pile = new Pile();
    const shade = new Shade(gpu.backend);
    const stills = new StillLayer({
      gpu,
      pile,
      shade,
      source: this.#options.source,
      memory,
      blank: this.#look.blank,
      onNeedsFrame,
    });
    const stage: Stage = {
      gpu,
      root: new Container(),
      ground: new GroundLayer(this.#look.screenTitle, dpr),
      pile,
      shade,
      frames: new FrameLayer(pile),
      stills,
      drawings: new DrawingLayer({
        pile,
        stills,
        shade,
        faces: this.#options.faces,
        onNeedsFrame,
      }),
      lettering,
      titles: new TitleLayer(lettering, this.#look, dpr),
      interaction: new InteractionLayer(lettering, this.#look, dpr),
    };
    stage.root.addChild(stage.ground.view, pile.view, stage.titles.view, stage.interaction.view);
    for (const frame of this.#frames.values()) putFrame(stage, frame);
    for (const screen of this.#screens.values()) putScreen(stage, screen);
    for (const drawing of this.#drawings.values()) stage.drawings.put(drawing);
    return stage;
  }

  /** The canvas is clear but for what is drawn on it: the board's ground is under the live pages. */
  #paintGround(): void {
    const { background } = this.#look;
    this.#host.style.backgroundColor = `#${background.toString(16).padStart(6, "0")}`;
  }

  #dismantle(): void {
    const stage = this.#stage;
    if (!stage) return;
    this.#stage = null;
    // First, so that no bind group of it still holds the textures the layers destroy.
    stage.gpu.close();
    destroyStage(stage);
  }

  #recover(): void {
    if (this.#closed) return;
    const now = performance.now();
    if (now - this.#lostAt < LOSS_WINDOW_MS && this.#order.length > 1) {
      this.#order = this.#order.slice(1);
    }
    this.#lostAt = now;
    this.#dismantle();
    this.#open().catch((error: unknown) => this.#options.onFailed?.(error));
  }
}

function placeStage(stage: Stage, camera: Camera, size: ViewSize): void {
  const origin = originOf(camera, size);
  stage.ground.place(camera, size, origin);
  stage.pile.view.position.set(origin.x, origin.y);
  stage.pile.view.scale.set(camera.zoom);
  stage.drawings.place(camera, size);
  stage.stills.place(camera, size);
  stage.frames.place(camera, size);
  stage.titles.place(camera, size, origin);
  stage.interaction.place(camera, size, origin);
}

/** All but its GPU. */
function destroyStage(stage: Stage): void {
  stage.ground.destroy();
  stage.drawings.destroy();
  stage.pile.destroy();
  stage.frames.destroy();
  stage.stills.destroy();
  stage.shade.plain.destroy();
  destroyDrawn(stage.shade.ramp);
  stage.titles.destroy();
  stage.interaction.destroy();
  stage.lettering.destroy();
  stage.root.destroy({ children: true });
}

function putFrame(stage: Stage, frame: Frame): void {
  stage.frames.put(frame);
  stage.titles.put(frame.id, frame, frame.name, frame);
}

function putScreen(stage: Stage, screen: Screen): void {
  stage.stills.put(screen);
  stage.titles.put(screen.id, screen, screen.name, null, screen.nameEnd);
}
