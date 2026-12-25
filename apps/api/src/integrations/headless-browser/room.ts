/**
 * A room of a size, entered by what takes a share of it, first come, first in: a page that needs
 * much of it waits for the pages before it, and those after it wait their turn behind it.
 */
export function roomOf(size: number) {
  let left = size;
  const waiting: { share: number; enter: () => void }[] = [];
  const letIn = () => {
    for (let next = waiting[0]; next && next.share <= left; next = waiting[0]) {
      waiting.shift();
      left -= next.share;
      next.enter();
    }
  };
  /** Waits until `asked` is free, at most the whole room, and answers how to give it back. */
  return async function enter(asked: number): Promise<() => void> {
    const share = Math.min(asked, size);
    await new Promise<void>((resolve) => {
      waiting.push({ share, enter: resolve });
      letIn();
    });
    return () => {
      left += share;
      letIn();
    };
  };
}

/**
 * The memory the browsers of one process may take between them, in megabytes: the worker's 1,536 less its own. Past it, the kernel kills a browser mid-drawing.
 */
const MEMORY_MB = 1_250;
export const enterMemory = roomOf(MEMORY_MB);
/** What a page takes, its browser and a 3D scene with it, then each million pixels it is captured at. */
const PAGE_MB = 180;
const MEGAPIXEL_MB = 18;
/** Whole megabytes: a sum of fractions given back in another order would leave the room short. */
export const megabytesOf = (pixels: number): number =>
  Math.ceil(PAGE_MB + (MEGAPIXEL_MB * pixels) / 1e6);
/** The most a page of a quick drawing takes: two of them go at once. */
export const QUICK_PAGE_MB = MEMORY_MB / 2;
