import { type Camera, originOf, type ViewSize } from "@app/canvas/render/camera";
import { keptScreens } from "@/lib/kept-screens";
import { LiveLayer } from "../engine/live-layer";
import { type PackageSource, ScreenPackages } from "../engine/packages";
import type { PageSnapshot, ScreenPlace } from "../engine/page-store";
import type { WarningMarks } from "../engine/screen-marks";
import type { UseLabels } from "../engine/use-control";
import type { LiveView } from "../engine/view-motion";
import { MARK_ROOM } from "../engine/warning-mark";
import type { ScreenTitle } from "./page-scene";

/** What a board says of its screens' pages, and lets do in them; nothing for a page only drawn. */
export interface LiveScreensOptions {
  /** What follows the name of a screen an agent just wrote (BRD-07). */
  readonly agentMark?: string;
  readonly markWarnings?: WarningMarks["mount"];
  /** What the control that uses a screen in place is called. */
  readonly useScreen?: UseLabels;
  /** The board's reads of its pages kept on the machine. */
  readonly packages?: { readonly board: string; readonly source: PackageSource };
  /** The board's `filesSeal` as it opens: with none, the first pages are read from their address. */
  readonly filesSeal?: string;
}

/**
 * The live pages of a page's screens, between the board's ground and the canvas of `@app/canvas`,
 * which opens over each once it can be seen: the live layer, given the page's screens and the
 * canvas's own camera.
 */
export class LiveScreens {
  readonly layer: LiveLayer;
  readonly #options: LiveScreensOptions;
  readonly #packages: ScreenPackages | null;
  readonly #abort = new AbortController();
  #screens: PageSnapshot["screens"] = new Map();
  /** The same, in their order. */
  #boxes: readonly ScreenPlace[] = [];
  #view: LiveView | null = null;
  /** A place, or the view's size, changed since the last frame. */
  #isMoved = false;
  #marked: readonly string[] = [];

  /** `onOpen` is told which pages can be seen, `onMark` that other names wear the agent's mark. */
  constructor(
    host: HTMLElement,
    options: LiveScreensOptions,
    { onOpen, onMark }: { onOpen: (ids: ReadonlySet<string>) => void; onMark: () => void },
  ) {
    this.#options = options;
    const of = (id: string) => this.#screens.get(id);
    this.layer = new LiveLayer({
      urlOf: (id) => of(id)?.url ?? null,
      nameOf: (id) => of(id)?.name ?? "",
      stillOf: (id) => of(id)?.stillUrl ?? null,
      page: () => this.#view && { screens: this.#boxes, view: this.#view },
      canvas: {
        open: onOpen,
        mark: (ids) => {
          this.#marked = ids;
          onMark();
        },
      },
      marksAgent: options.agentMark !== undefined,
      warnings: options.markWarnings && {
        of: (id) => of(id)?.drawnWarnings ?? [],
        mount: options.markWarnings,
      },
      useLabels: options.useScreen,
    });
    this.#packages = this.#open();
    if (options.filesSeal) this.setFilesSeal(options.filesSeal);
    this.layer.takeShells(this.#packages);
    host.prepend(this.layer.root);
    host.append(this.layer.marks);
    window.addEventListener("message", (event) => this.layer.said(event), {
      signal: this.#abort.signal,
    });
  }

  /** The page read again, or under a gesture: what each screen's page has to know of it. */
  update(screens: PageSnapshot["screens"]): void {
    const before = this.#screens;
    if (screens === before) return;
    this.#screens = screens;
    this.#boxes = [...screens.values()];
    if (
      screens.size !== before.size ||
      this.#boxes.some((screen) => !isPlacedAs(before.get(screen.id), screen))
    )
      this.#isMoved = true;
    // The first page drawn is no news of any screen.
    if (before.size === 0 && !this.#view) return;
    let isWritten = false;
    for (const screen of this.#boxes) {
      const was = before.get(screen.id);
      this.#tell(was, screen);
      if (was && (was.version !== screen.version || was.stillUrl !== screen.stillUrl))
        isWritten = true;
    }
    // Its page is to be laid, or kept on the machine, though nothing moved to have it looked for.
    if (isWritten) this.layer.scan();
  }

  /** In the frame the canvas is drawn in: the pages move with it. */
  follow(camera: Camera, size: ViewSize): void {
    const was = this.#view;
    if (was && (was.width !== size.width || was.height !== size.height)) this.#isMoved = true;
    this.#view = viewOf(camera, size);
    const isMoved = this.#isMoved;
    this.#isMoved = false;
    this.layer.sync(this.#view, this.#boxes, isMoved);
  }

  /** Whether a hand is at something on the board: no page is laid meanwhile. */
  hold(isHeld: boolean): void {
    this.layer.hold(isHeld);
  }

  /** What is written over a screen: one an agent just wrote says so after its name. */
  titleOf({ id, name, drawnWarnings }: ScreenPlace): ScreenTitle {
    const { agentMark, markWarnings } = this.#options;
    return {
      name: this.#marked.includes(id) ? `${name} · ${agentMark}` : name,
      nameEnd: markWarnings && drawnWarnings?.length ? MARK_ROOM : 0,
    };
  }

  /** One screen alone selected shows its size under it. */
  select(ids: readonly string[]): void {
    this.layer.select(ids);
  }

  /** The board's `filesSeal`, from each read of it: pages kept on the machine wait for its index. */
  setFilesSeal(seal: string): void {
    this.#packages?.setSeal(seal);
  }

  close(): void {
    this.#abort.abort();
    this.#packages?.close();
    this.layer.dispose();
  }

  #tell(was: ScreenPlace | undefined, screen: ScreenPlace): void {
    const { id } = screen;
    if (was === screen) return;
    if (!was) {
      if (screen.byAgent) this.layer.refresh(id, true);
      return;
    }
    if (was.version !== screen.version) this.layer.refresh(id, screen.byAgent);
    if (was.name !== screen.name) this.layer.rename(id);
    if (String(was.drawnWarnings ?? []) !== String(screen.drawnWarnings ?? []))
      this.layer.rewarn(id);
    // Drawn again sized by its viewport, or no longer: its still or its live page.
    if ((was.stillUrl ?? null) !== (screen.stillUrl ?? null)) this.layer.refresh(id, false);
  }

  /** Kept where the shell was checked, Chromium and WebKit. */
  #open(): ScreenPackages | null {
    const { packages } = this.#options;
    if (!packages || / Firefox\//.test(navigator.userAgent)) return null;
    const store = keptScreens();
    if (!store) return null;
    return new ScreenPackages(
      packages.board,
      packages.source,
      store,
      (id) => {
        const screen = this.#screens.get(id);
        return screen?.url ? { version: screen.version, url: screen.url } : null;
      },
      (id) => this.layer.refresh(id, false),
      () => this.layer.packageReady(),
    );
  }
}

/** The view as the layers laid with the canvas read it, on the device's pixels as the canvas is. */
export function viewOf(camera: Camera, size: ViewSize): LiveView {
  const { x, y } = originOf(camera, size);
  const { zoom } = camera;
  return { x: -x / zoom, y: -y / zoom, zoom, width: size.width, height: size.height };
}

const isPlacedAs = (was: ScreenPlace | undefined, { x, y, w, h }: ScreenPlace) =>
  was !== undefined && was.x === x && was.y === y && was.w === w && was.h === h;
