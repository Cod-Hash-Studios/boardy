import type { CutAnswer, CutRequest } from "./tile-messages";
import type { TileSource } from "./tile-store";
import type { Picture, TileRequest } from "./tiles";

/**
 * Tiles cut from the board's images, and of its words, in a worker (`cutTiles`), which the caller
 * starts: only its bundler knows the worker's address. All is read, decoded, written and cut there, so the page's
 * own thread only hands each tile to the GPU.
 */
export class PictureSource implements TileSource {
  readonly #worker: Worker;
  readonly #asked = new Map<number, (image: ImageBitmap | null) => void>();
  #next = 0;

  constructor(worker: Worker) {
    this.#worker = worker;
    worker.addEventListener("message", ({ data }: MessageEvent<CutAnswer>) => {
      this.#asked.get(data.id)?.(data.image);
      this.#asked.delete(data.id);
    });
    // A worker that never started answers nothing: what was asked of it is not to be had.
    worker.addEventListener("error", () => {
      for (const answer of this.#asked.values()) answer(null);
      this.#asked.clear();
    });
  }

  load({ still, part, width, height, imageWidth }: TileRequest): Promise<ImageBitmap | null> {
    const { writing, w, h } = still;
    const of = writing ? { writing, w, h } : pictureFor(still.pictures, imageWidth);
    if (!of) return Promise.resolve(null);
    const id = this.#next++;
    return new Promise((resolve) => {
      this.#asked.set(id, resolve);
      const request: CutRequest = { id, of, part, width, height };
      this.#worker.postMessage(request);
    });
  }
}

/** What a picture may lack of the width asked: 1280 pixels do for 1440, a third of the next one's weight. */
const NEARLY = 7 / 8;

/** The lightest image `width` wide, an eighth less at most, else the widest there is. */
export function pictureFor<P extends Picture>(pictures: readonly P[], width: number): P | null {
  const rising = [...pictures].sort((a, b) => a.width - b.width);
  return rising.find((picture) => picture.width >= width * NEARLY) ?? rising.at(-1) ?? null;
}
