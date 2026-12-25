import { Container, Sprite } from "pixi.js";
import { type Bounds, holds, middleOf, overlaps } from "../geometry/bounds";
import { turned } from "../geometry/geometry";
import { SpatialIndex } from "../geometry/spatial-index";
import { radians } from "../tools/outline";
import { type Camera, shownBounds, type ViewSize } from "./camera";
import type { Gpu } from "./gpu";
import { LaidArea, MARGIN } from "./laid-area";
import type { Pile } from "./pile";
import type { Shade } from "./shade";
import { SheetTextures } from "./sheet-textures";
import { type Tile, type TiledStill, type TileSource, TileStore } from "./tile-store";
import { boxOf, placeOf, type Still, sharpLevel, tilesIn } from "./tiles";

/** Words whose letters stay under so many device pixels up to the next level are not drawn: nothing of them reads. */
const LEAST_SIZE = 3;
/** How strongly the ink of a screen with no image yet covers its section: seen on every level's grey. */
const WAITING = 0.16;
/** The tiles are drawn just over the whole image, in a pile whose places are halves apart. */
const DETAIL = 0.25;
/**
 * How long a screen's image takes to give way to its live page, over which it fades: seen closely the
 * page is the sharper of the two, and a screen went from soft to sharp at once under the eye.
 */
const OPENS_MS = 140;

/** A still, and its place in the pile it is drawn in. */
type Piled = Still & { readonly order: number };

/** A still as drawn: one sprite of its whole image, and over it, seen closely, its tiles. */
interface Drawn {
  current: TiledStill;
  /** What it showed before its image changed, drawn until the new one is there: never a blank. */
  former: TiledStill | null;
  readonly base: Sprite;
  detail: Container | null;
  order: number;
  /** Whether what is under it shows through: it is drawn at one level at a time, and never blank. */
  readonly isClear: boolean;
  /** What it is drawn from now, while in view. */
  shown: Tile[];
  /** As of the last look. */
  inView: boolean;
  /** When its live page was first to show, while its image still fades over it. */
  opensAt: number | null;
}

/** The screens' images, the pictures and the words of the drawings, each at the level the view needs, from the tiles the store holds. */
export class StillLayer {
  readonly #pile: Pile;
  readonly #shade: Shade;
  readonly #textures: SheetTextures;
  readonly #store: TileStore;
  readonly #onNeedsFrame: () => void;
  readonly #drawn = new Map<string, Drawn>();
  readonly #ownerOf = new Map<TiledStill, Drawn>();
  readonly #changed = new Set<Drawn>();
  readonly #index = new SpatialIndex();
  readonly #inView = new Set<Drawn>();
  /** The screens whose live page shows, through the hole drawn in place of their image. */
  #live: ReadonlySet<string> = new Set();
  /** What the last look asked for, and the level it was made at. */
  readonly #area = new LaidArea(MARGIN.stills, sharpLevel);
  /** What the view shows, without the margin. */
  #seen: Bounds | null = null;
  #blank: number;

  constructor(options: {
    gpu: Gpu;
    pile: Pile;
    shade: Shade;
    source: TileSource;
    memory: number;
    /** The ink a screen is laid in until its first image. */
    blank: number;
    onNeedsFrame: () => void;
  }) {
    this.#blank = options.blank;
    this.#pile = options.pile;
    this.#shade = options.shade;
    this.#onNeedsFrame = options.onNeedsFrame;
    this.#textures = new SheetTextures(options.gpu);
    this.#store = new TileStore({
      source: options.source,
      sheets: this.#textures,
      memory: options.memory,
      onChange: (still) => {
        const drawn = this.#ownerOf.get(still);
        if (drawn) this.#changed.add(drawn);
      },
      onArrival: options.onNeedsFrame,
      onRetry: () => {
        this.#area.clear();
        options.onNeedsFrame();
      },
    });
  }

  get store(): TileStore {
    return this.#store;
  }

  /** The screens in view drawn from fewer texels than the view has pixels, for a bench's figures. */
  get blurred(): number {
    let count = 0;
    const seen = this.#seen;
    if (!seen) return count;
    for (const { current } of this.#inView) {
      if (this.#live.has(current.still.id)) continue;
      const { wanted } = current;
      if (wanted === null || !overlaps(current.still, seen)) continue;
      const sharp = [...current.tiles.values()].some(
        ({ level }) => level.level >= wanted && isReady(current, level.level, seen),
      );
      if (!sharp) count++;
    }
    return count;
  }

  put(still: Piled, isClear = false): void {
    const bounds = still.angle ? boxOf(still, still.angle, still) : still;
    this.#index.put([[still.id, bounds]]);
    const drawn = this.#drawn.get(still.id);
    if (!drawn) {
      this.#area.clear();
      const base = new Sprite({ texture: this.#shade.plain });
      const made: Drawn = {
        current: tiled(still),
        former: null,
        base,
        detail: null,
        order: still.order,
        isClear,
        shown: [],
        inView: false,
        opensAt: null,
      };
      this.#drawn.set(still.id, made);
      this.#ownerOf.set(made.current, made);
      this.#changed.add(made);
      return;
    }
    drawn.order = still.order;
    if (drawn.inView) this.#pile.lay(drawn.base, still.order);
    if (drawn.detail) this.#pile.lay(drawn.detail, still.order + DETAIL);
    if (sameImage(drawn.current.still, still)) {
      // Moved whole within what the last look saw, it needs no tile it does not have.
      const { bounds: looked, scale: level } = this.#area;
      const isKnown = drawn.inView || (level !== null && isUnread(still, level));
      if (!looked || !isKnown || !holds(looked, bounds)) this.#area.clear();
      drawn.current.still = still;
    } else {
      this.#area.clear();
      // Two changes in a row: what is drawn is still the first of the three.
      if (drawn.former && !isEmpty(drawn.former)) this.#forget(drawn.current);
      else {
        if (drawn.former) this.#forget(drawn.former);
        drawn.former = drawn.current;
      }
      drawn.current = tiled(still);
      this.#ownerOf.set(drawn.current, drawn);
    }
    this.#changed.add(drawn);
  }

  remove(id: string): void {
    const drawn = this.#drawn.get(id);
    if (!drawn) return;
    this.#drawn.delete(id);
    this.#changed.delete(drawn);
    this.#inView.delete(drawn);
    this.#index.remove([id]);
    this.#forget(drawn.current);
    if (drawn.former) this.#forget(drawn.former);
    drawn.base.destroy();
    drawn.detail?.destroy({ children: true });
  }

  /** Whether it is drawn as it now is, nothing in the place of what it is waiting for. */
  isShown(id: string): boolean {
    const drawn = this.#drawn.get(id);
    if (!drawn || this.#changed.has(drawn)) return false;
    return !drawn.inView || (drawn.former === null && drawn.shown.length > 0);
  }

  setLive(live: ReadonlySet<string>): void {
    for (const id of [...this.#live, ...live]) {
      const drawn = this.#drawn.get(id);
      if (!drawn || this.#live.has(id) === live.has(id)) continue;
      drawn.opensAt = live.has(id) && drawn.inView ? performance.now() : null;
      this.#changed.add(drawn);
    }
    this.#live = live;
  }

  setBlank(blank: number): void {
    this.#blank = blank;
    for (const drawn of this.#inView) this.#changed.add(drawn);
  }

  /** Asks for what the view needs, takes in what arrived, and draws again the screens it changed. */
  place(camera: Camera, size: ViewSize): void {
    this.#seen = shownBounds(camera, size);
    const bounds = this.#area.next(camera, size);
    if (bounds) this.#look(bounds, camera.zoom * size.dpr);
    this.#store.write();
    const now = performance.now();
    const changed = [...this.#changed];
    this.#changed.clear();
    for (const drawn of changed) this.#compose(drawn, now);
    if (this.#changed.size > 0) this.#onNeedsFrame();
  }

  /** After the pile it drew in; what is out of view is in none. */
  destroy(): void {
    this.#store.close();
    for (const { base } of this.#drawn.values()) if (!base.destroyed) base.destroy();
    this.#textures.destroy();
  }

  #look(bounds: Bounds, density: number): void {
    const level = sharpLevel(density);
    const was = new Set(this.#inView);
    this.#inView.clear();
    for (const id of this.#index.search(bounds)) {
      const drawn = this.#drawn.get(id);
      if (!drawn || isUnread(drawn.current.still, level)) continue;
      was.delete(drawn);
      this.#inView.add(drawn);
      if (!drawn.inView) this.#pile.lay(drawn.base, drawn.order);
      drawn.inView = true;
      this.#changed.add(drawn);
    }
    for (const drawn of was) {
      drawn.inView = false;
      drawn.base.removeFromParent();
      this.#changed.add(drawn);
    }
    this.#store.look(
      Array.from(this.#inView, ({ current }) => current),
      bounds,
      density,
    );
  }

  #forget(still: TiledStill): void {
    this.#store.forget(still);
    this.#ownerOf.delete(still);
  }

  #compose(drawn: Drawn, now: number): void {
    const { current } = drawn;
    const { still } = current;
    if (drawn.former && this.#isReady(current, current.wanted)) {
      this.#forget(drawn.former);
      drawn.former = null;
    }
    // Drawn in the screen's own turn, a hole lets through none of what lies over the screen, and its
    // tiles are asked for all the same: the image is there the moment the page goes.
    const isHole = this.#live.has(still.id);
    drawn.base.blendMode = isHole ? "erase" : "normal";
    const shown = drawn.former ?? current;
    const only = drawn.isClear ? this.#onlyLevelOf(shown) : undefined;
    const left = drawn.opensAt === null ? 0 : 1 - (now - drawn.opensAt) / OPENS_MS;
    const isOpening = isHole && drawn.inView && left > 0;
    if (isOpening) this.#changed.add(drawn);
    else drawn.opensAt = null;
    const finest = isHole && !isOpening ? null : this.#finestWhole(shown, only);
    const whole = isHole ? null : finest;
    // What was there shows as it was, where it now is: words are never stretched.
    const { writing, w, h } = shown.still;
    const at = writing ? { ...still, writing, w, h } : still;
    drawn.base.visible = !drawn.isClear || whole !== null;
    drawn.base.alpha = whole || isHole ? 1 : WAITING;
    if (whole?.place) {
      drawn.base.texture = this.#textures.textureOf(whole.place.slot);
      drawn.base.tint = 0xffffff;
      this.#lay(drawn.base, at, whole);
    } else {
      drawn.base.texture = this.#shade.plain;
      drawn.base.tint = isHole ? 0xffffff : this.#blank;
      drawn.base.rotation = 0;
      drawn.base.position.set(still.x, still.y);
      drawn.base.setSize(still.w, still.h);
    }
    const cells = drawn.inView && (!isHole || isOpening) ? this.#cellsOf(shown, only) : [];
    // Over the hole, one image alone: two would show through each other.
    if (isOpening && finest && !this.#isReady(shown, shown.wanted))
      cells.splice(0, cells.length, finest);
    else if (isOpening && finest && cells.length === 0) cells.push(finest);
    this.#composeDetail(drawn, at, cells);
    if (drawn.detail) drawn.detail.alpha = isOpening ? left : 1;
    for (const tile of drawn.shown) tile.shown = false;
    drawn.shown = drawn.inView && whole ? [whole, ...cells] : cells;
    for (const tile of drawn.shown) tile.shown = true;
  }

  #composeDetail(drawn: Drawn, at: Still, cells: readonly Tile[]): void {
    if (cells.length === 0) {
      drawn.detail?.destroy({ children: true });
      drawn.detail = null;
      return;
    }
    if (!drawn.detail) {
      drawn.detail = new Container();
      this.#pile.lay(drawn.detail, drawn.order + DETAIL);
    }
    const { detail } = drawn;
    for (const [index, tile] of cells.entries()) {
      if (!tile.place) continue;
      const texture = this.#textures.textureOf(tile.place.slot);
      let sprite = detail.children[index] as Sprite | undefined;
      if (sprite) sprite.texture = texture;
      else {
        sprite = new Sprite(texture);
        detail.addChild(sprite);
      }
      this.#lay(sprite, at, tile);
    }
    while (detail.children.length > cells.length) detail.children.at(-1)?.destroy();
  }

  #lay(sprite: Sprite, still: Still, { level, column, row }: Tile): void {
    const { on } = placeOf(still, level, column, row);
    const angle = radians(still.angle ?? 0);
    const [corner = on] = turned([on], angle, middleOf(still));
    sprite.rotation = angle;
    sprite.position.set(corner.x, corner.y);
    sprite.setSize(on.w, on.h);
  }

  /** The densest image of the whole in one tile; of one level alone when it is given. */
  #finestWhole(shown: TiledStill, only: number | null | undefined): Tile | null {
    let finest: Tile | null = null;
    for (const { level, held } of shown.tiles.values()) {
      if (level.columns * level.rows > 1) continue;
      if (only !== undefined && level.level !== only) continue;
      if (finest && finest.level.level > level.level) continue;
      const tile = held.get(0);
      if (tile?.state === "ready") finest = tile;
    }
    return finest;
  }

  /**
   * The tiles drawn over the whole image, the densest last. The level wanted alone once all it needs
   * is there; until then, every tile held, so a screen seen before is never less sharp than it was.
   */
  #cellsOf(shown: TiledStill, only: number | null | undefined): Tile[] {
    const { bounds } = this.#area;
    if (!bounds) return [];
    const alone = only === undefined && this.#isReady(shown, shown.wanted) ? shown.wanted : only;
    const cells: Tile[] = [];
    const levels = [...shown.tiles.values()].sort((a, b) => a.level.level - b.level.level);
    for (const { level, held } of levels) {
      if (level.columns * level.rows === 1) continue;
      if (alone !== undefined && level.level !== alone) continue;
      const range = tilesIn(shown.still, level, bounds);
      if (!range) continue;
      for (const tile of held.values()) {
        const { column, row } = tile;
        const inside =
          column >= range.left && column <= range.right && row >= range.top && row <= range.bottom;
        if (inside && tile.state === "ready") cells.push(tile);
      }
    }
    return cells;
  }

  /**
   * The one level what is seen through is drawn at: two over each other would show both. The one
   * wanted once it holds all the view shows, else the densest that does; `null` when none does.
   */
  #onlyLevelOf(shown: TiledStill): number | null {
    const seen = this.#seen;
    if (!seen) return null;
    const levels = [...shown.tiles.keys()].sort((a, b) => b - a);
    if (shown.wanted !== null) levels.unshift(shown.wanted);
    // Out of the view, in its margin: what the last look asked for says it as well.
    const bounds = this.#area.bounds ?? seen;
    return (
      levels.find((level) => isReady(shown, level, seen)) ??
      levels.find((level) => isReady(shown, level, bounds)) ??
      null
    );
  }

  /** Whether a level holds every tile the last look saw of a screen. */
  #isReady(shown: TiledStill, at: number | null): boolean {
    const { bounds } = this.#area;
    return at !== null && bounds !== null && isReady(shown, at, bounds);
  }
}

/** Whether a level holds every tile of a screen that `seen` meets. */
function isReady(shown: TiledStill, at: number, seen: Bounds): boolean {
  const asked = shown.tiles.get(at);
  const range = asked && tilesIn(shown.still, asked.level, seen);
  if (!range) return false;
  for (let row = range.top; row <= range.bottom; row++) {
    for (let column = range.left; column <= range.right; column++) {
      const tile = asked.held.get(row * asked.level.columns + column);
      if (tile?.state !== "ready") return false;
    }
  }
  return true;
}

/** Judged by the level, not the zoom: within one, the board is not looked at again. */
function isUnread({ writing }: Still, level: number): boolean {
  return writing !== undefined && writing.size * 2 ** level < LEAST_SIZE;
}

function tiled(still: Still): TiledStill {
  return { still, tiles: new Map(), wanted: null };
}

function isEmpty(still: TiledStill): boolean {
  for (const { held } of still.tiles.values()) {
    for (const tile of held.values()) if (tile.state === "ready") return false;
  }
  return true;
}

/** Whether two states of a screen are drawn from the same tiles: it only moved, or was signed again. */
function sameImage(a: Still, b: Still): boolean {
  return (
    a.version === b.version &&
    a.w === b.w &&
    a.h === b.h &&
    a.angle === b.angle &&
    a.pictures.length === b.pictures.length &&
    a.pictures.every((picture, index) => picture.width === b.pictures[index]?.width)
  );
}
