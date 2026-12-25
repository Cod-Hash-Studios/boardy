/** What a folder of thousands of files needs: its writes gathered, its reads a few at a time. */

/**
 * `write`, run once for all the calls made while it runs: each resolves once a run begun after it is
 * done. What it writes is whole each time, so one a call would cost the square of their number.
 */
export function gathered(write: () => Promise<void>): () => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  let next: Promise<void> | null = null;
  return () => {
    next ??= last
      .catch(() => {
        // Told to who asked for it.
      })
      .then(() => {
        next = null;
        return write();
      });
    last = next;
    return last;
  };
}

/** Runs the work given `most` at once, the rest in the order it came. */
export function atMost(most: number): <T>(work: () => Promise<T>) => Promise<T> {
  let free = most;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (free > 0) free -= 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}
