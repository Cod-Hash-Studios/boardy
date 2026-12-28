/** So many at a time, the others in the order they came. */
export class Places {
  readonly #most: number;
  #taken = 0;
  readonly #waiting: (() => void)[] = [];

  constructor(most: number) {
    this.#most = most;
  }

  get waiting(): number {
    return this.#waiting.length;
  }

  /** Answers what gives the place back, once; `null` when it was no longer wanted. */
  async take(signal?: AbortSignal, onWait?: () => void): Promise<(() => void) | null> {
    if (signal?.aborted) return null;
    if (this.#taken >= this.#most) {
      onWait?.();
      const isCome = await new Promise<boolean>((resolve) => {
        const come = () => {
          signal?.removeEventListener("abort", leave);
          resolve(true);
        };
        const leave = () => {
          this.#waiting.splice(this.#waiting.indexOf(come), 1);
          resolve(false);
        };
        this.#waiting.push(come);
        signal?.addEventListener("abort", leave, { once: true });
      });
      // The place was handed over, still counted as taken.
      if (!isCome) return null;
    } else this.#taken++;
    let isHeld = true;
    return () => {
      if (!isHeld) return;
      isHeld = false;
      const next = this.#waiting.shift();
      if (next) next();
      else this.#taken--;
    };
  }
}
