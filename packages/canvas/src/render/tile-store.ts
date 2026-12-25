import type { Bounds } from "../geometry/bounds";
import { SheetPacker, type Slot } from "./sheet-packer";
import {
  type Level,
  levelOf,
  placeOf,
  requestOf,
  rootLevel,
  SHEET_SIDE,
  type Still,
  type TileRequest,
  tilesIn,
  wantedLevel,
} from "./tiles";

/** Where tiles come from. `null` when an image cannot be had: it is asked for again later. */
export interface TileSource {
  load(request: TileRequest): Promise<ImageBitmap | null>;
}

/** Where tiles go: the GPU's sheets, by index. */
export interface Sheets {
  open(sheet: number): void;
  /** `drawn` is the part of the image that is drawn, in its texels. */
  write(sheet: number, slot: Slot, image: ImageBitmap, drawn: Bounds): void;
  /** The slot is another's from now on. */
  release(slot: Slot): void;
}

export interface Tile {
  readonly owner: TiledStill;
  readonly level: Level;
  readonly column: number;
  readonly row: number;
  state: "waiting" | "loading" | "arrived" | "ready" | "failed" | "dropped";
  /** The last look at the board that needed it. */
  needed: number;
  /** Whether a screen in view is drawn from it, needed or a stand-in for one that loads. */
  shown: boolean;
  /** How soon it is loaded: the lowest first. */
  rank: number;
  image: ImageBitmap | null;
  place: { sheet: number; slot: Slot } | null;
  retryAt: number;
}

/** A screen and what is held of its image. */
export interface TiledStill {
  still: Still;
  readonly tiles: Map<number, { level: Level; held: Map<number, Tile> }>;
  /** The level its tiles are asked at, while it is in view. */
  wanted: number | null;
}

export const BYTES_PER_SHEET = SHEET_SIDE * SHEET_SIDE * 4;
/**
 * Fourteen sheets, the frames' box and the shade lines are drawn from: the sixteen textures a draw
 * can read at once on every GPU, so the board stays one draw and a tile arriving changes four corners.
 */
export const DEFAULT_MEMORY = 14 * BYTES_PER_SHEET;
/**
 * What is asked of the source at once: enough to keep its decoder busy, few enough to change course.
 * Counted in texels too, for a board seen whole needs a thousand tiles, each a tenth of a full one.
 */
const LOADING_TEXELS = 8 * 512 * 512;
const LOADING_AT_ONCE = 64;
/** What one frame writes to the GPU at most, so that images arriving never cost a gesture a frame. */
const WRITE_MS = 1.5;
const WRITE_TEXELS = 6 * 512 * 512;
/** However small they are: the GPU pays for each one, after the page's thread is done with it. */
const WRITES = 32;
const RETRY_MS = 5000;

/**
 * Which tiles are held, which are asked for and which give way: the graphics memory's budget. A look
 * at the board says what it needs, the nearest to the view's centre first; what the last look did
 * not need gives way, the longest unneeded and the largest first, so that the small images of a board
 * seen whole outlive those of a screen seen closely; what a screen in view is still drawn from goes after
 * all the rest. When all that is held is needed, nothing more is loaded: the farthest from the centre
 * stay at the level they have.
 */
export class TileStore {
  readonly #source: TileSource;
  readonly #sheets: Sheets;
  readonly #capacity: number;
  readonly #packers: SheetPacker[] = [];
  readonly #onChange: (still: TiledStill) => void;
  readonly #onArrival: () => void;
  readonly #onRetry: () => void;
  readonly #ready = new Set<Tile>();
  #look = 0;
  #queue: Tile[] = [];
  #arrived: Tile[] = [];
  /** What may give way, the first to go last; made once per look, when memory runs out. */
  #leaving: Tile[] | null = null;
  #loading = 0;
  #loadingTexels = 0;
  #full = false;
  #closed = false;
  #retry: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    source: TileSource;
    sheets: Sheets;
    memory: number;
    /** A screen's tiles changed: it is drawn from others. */
    onChange: (still: TiledStill) => void;
    /** A tile waits for `write`: a frame is needed. */
    onArrival: () => void;
    /** An image that could not be had may be asked for again: a look is needed. */
    onRetry: () => void;
  }) {
    this.#source = options.source;
    this.#sheets = options.sheets;
    this.#capacity = Math.max(1, Math.floor(options.memory / BYTES_PER_SHEET));
    this.#onChange = options.onChange;
    this.#onArrival = options.onArrival;
    this.#onRetry = options.onRetry;
  }

  /** The graphics memory the sheets take, in bytes. */
  get memory(): number {
    return this.#packers.length * BYTES_PER_SHEET;
  }

  /** Tiles on their way: what a full memory leaves out is not. */
  get pending(): number {
    return (this.#full ? 0 : this.#queue.length) + this.#loading + this.#arrived.length;
  }

  /** Whether the last look needed more than the memory holds. */
  get full(): boolean {
    return this.#full;
  }

  /**
   * Asks for what `seen` needs of the screens in view, `density` device pixels to a board pixel, and
   * nothing any more for the others. Tiles already held are kept while memory allows.
   */
  look(inView: Iterable<TiledStill>, seen: Bounds, density: number): void {
    this.#look++;
    this.#leaving = null;
    this.#full = false;
    const queue: Tile[] = [];
    const now = performance.now();
    const centre = { x: seen.x + seen.w / 2, y: seen.y + seen.h / 2 };
    const ask = (entry: TiledStill, level: number, first: boolean) => {
      const held = this.#levelOf(entry, level);
      const range = tilesIn(entry.still, held.level, seen);
      if (!range) return;
      const { still } = entry;
      for (let row = range.top; row <= range.bottom; row++) {
        for (let column = range.left; column <= range.right; column++) {
          const tile = this.#tileOf(entry, held, column, row);
          tile.needed = this.#look;
          const again = tile.state === "failed" && now >= tile.retryAt;
          if (tile.state !== "waiting" && tile.state !== "dropped" && !again) continue;
          tile.state = "waiting";
          const x = still.x + ((column + 0.5) * still.w) / held.level.columns - centre.x;
          const y = still.y + ((row + 0.5) * still.h) / held.level.rows - centre.y;
          // Every screen's first image comes before any screen's sharp one.
          tile.rank = Math.hypot(x, y) + (first ? 0 : 1e12);
          queue.push(tile);
        }
      }
    };
    for (const entry of inView) {
      if (entry.still.pictures.length === 0 && !entry.still.writing) continue;
      const wanted = wantedLevel(entry.still, density);
      entry.wanted = wanted;
      const root = rootLevel(entry.still);
      if (root < wanted && !hasReady(entry)) ask(entry, root, true);
      ask(entry, wanted, false);
    }
    // Popped from its end.
    this.#queue = queue.sort((a, b) => b.rank - a.rank);
    this.#pump();
  }

  /** Writes to the GPU what arrived, within what a frame can give. */
  write(): void {
    const start = performance.now();
    let texels = 0;
    let written = 0;
    while (written < WRITES && texels < WRITE_TEXELS && performance.now() - start < WRITE_MS) {
      const tile = this.#arrived.shift();
      if (!tile) return;
      const { image } = tile;
      tile.image = null;
      if (!image) continue;
      // Asked for by an older look: a tile the view left is not worth another's place.
      const place = tile.needed === this.#look ? this.#placeFor(image) : null;
      if (place) {
        const { drawn } = placeOf(tile.owner.still, tile.level, tile.column, tile.row);
        this.#sheets.write(place.sheet, place.slot, image, drawn);
        texels += image.width * image.height;
        written++;
        tile.place = place;
        tile.state = "ready";
        this.#ready.add(tile);
        this.#onChange(tile.owner);
      } else {
        tile.state = "dropped";
      }
      image.close();
    }
    if (this.#arrived.length > 0) this.#onArrival();
  }

  /** Lets go of all that is held of a screen: it left the board, or its image changed. */
  forget(entry: TiledStill): void {
    for (const { held } of entry.tiles.values()) for (const tile of held.values()) this.#drop(tile);
    entry.tiles.clear();
  }

  close(): void {
    this.#closed = true;
    if (this.#retry) clearTimeout(this.#retry);
    for (const tile of this.#arrived) tile.image?.close();
    this.#arrived = [];
    this.#queue = [];
  }

  #levelOf(entry: TiledStill, level: number) {
    let held = entry.tiles.get(level);
    if (!held) {
      held = { level: levelOf(entry.still, level), held: new Map() };
      entry.tiles.set(level, held);
    }
    return held;
  }

  #tileOf(
    owner: TiledStill,
    { level, held }: { level: Level; held: Map<number, Tile> },
    column: number,
    row: number,
  ): Tile {
    const index = row * level.columns + column;
    let tile = held.get(index);
    if (!tile) {
      tile = {
        owner,
        level,
        column,
        row,
        state: "waiting",
        needed: 0,
        shown: false,
        rank: 0,
        image: null,
        place: null,
        retryAt: 0,
      };
      held.set(index, tile);
    }
    return tile;
  }

  #pump(): void {
    while (
      this.#loading < LOADING_AT_ONCE &&
      this.#loadingTexels < LOADING_TEXELS &&
      !this.#full &&
      !this.#closed
    ) {
      const tile = this.#queue.pop();
      if (!tile) return;
      if (tile.state === "waiting") void this.#load(tile);
    }
  }

  async #load(tile: Tile): Promise<void> {
    tile.state = "loading";
    const { level, column, row, owner } = tile;
    const request = requestOf(owner.still, level, column, row);
    const texels = request.width * request.height;
    this.#loading++;
    this.#loadingTexels += texels;
    const image = await this.#source.load(request).catch(() => null);
    this.#loading--;
    this.#loadingTexels -= texels;
    // Forgotten while it loaded, or loaded for a stage that is gone.
    if (this.#closed || tile.state !== "loading") image?.close();
    else if (image) {
      tile.state = "arrived";
      tile.image = image;
      this.#arrived.push(tile);
      this.#onArrival();
    } else {
      tile.state = "failed";
      tile.retryAt = performance.now() + RETRY_MS;
      this.#retry ??= setTimeout(() => {
        this.#retry = null;
        this.#onRetry();
      }, RETRY_MS);
    }
    this.#pump();
  }

  #placeFor({ width, height }: ImageBitmap): { sheet: number; slot: Slot } | null {
    for (const [sheet, packer] of this.#packers.entries()) {
      const slot = packer.take(width, height);
      if (slot) return { sheet, slot };
    }
    if (this.#packers.length < this.#capacity) {
      const sheet = this.#packers.length;
      const packer = new SheetPacker(SHEET_SIDE);
      this.#packers.push(packer);
      this.#sheets.open(sheet);
      const slot = packer.take(width, height);
      return slot && { sheet, slot };
    }
    for (let tile = this.#nextToLeave(); tile?.place; tile = this.#nextToLeave()) {
      const { sheet } = tile.place;
      this.#drop(tile);
      this.#onChange(tile.owner);
      const slot = this.#packers[sheet]?.take(width, height);
      if (slot) return { sheet, slot };
    }
    this.#full = true;
    return null;
  }

  #nextToLeave(): Tile | null {
    const weight = ({ needed, place }: Tile) =>
      place ? (this.#look - needed) * place.slot.w * place.slot.h : 0;
    this.#leaving ??= [...this.#ready].sort((a, b) => weight(a) - weight(b));
    for (let tile = this.#leaving.pop(); tile; tile = this.#leaving.pop()) {
      if (tile.place && !tile.shown && tile.needed !== this.#look) return tile;
    }
    // Stand-ins are left: first one no longer drawn since, else the densest, which takes the most room.
    let next: Tile | null = null;
    for (const tile of this.#ready) {
      if (tile.needed === this.#look) continue;
      if (!tile.shown) return tile;
      if (!next || tile.level.level > next.level.level) next = tile;
    }
    return next;
  }

  #drop(tile: Tile): void {
    if (tile.place) {
      this.#packers[tile.place.sheet]?.give(tile.place.slot);
      this.#sheets.release(tile.place.slot);
    }
    tile.place = null;
    tile.image?.close();
    tile.image = null;
    tile.state = "dropped";
    this.#ready.delete(tile);
  }
}

function hasReady(entry: TiledStill): boolean {
  for (const { held } of entry.tiles.values()) {
    for (const tile of held.values()) if (tile.state === "ready") return true;
  }
  return false;
}
