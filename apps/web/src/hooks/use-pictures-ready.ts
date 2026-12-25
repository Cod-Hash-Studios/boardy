"use client";

import { useEffect, useRef, useState } from "react";

/** How long a grid waits for its first pictures before it shows without them. */
export const PICTURES_WAIT_MS = 1_000;

/**
 * Whether `sources` are decoded, or `wait` has passed since the first call: a grid shown once its
 * pictures are in comes in one piece, not as cards first and their pictures a second later. Once
 * true it stays true, so a later read with other addresses never takes the grid back to its skeleton.
 */
export function usePicturesReady(sources: readonly string[], wait = PICTURES_WAIT_MS): boolean {
  const key = sources.join("\n");
  const [ready, setReady] = useState(key === "");
  const started = useRef<number | null>(null);
  useEffect(() => {
    if (ready) return;
    if (key === "") {
      setReady(true);
      return;
    }
    started.current ??= performance.now();
    let live = true;
    const show = () => {
      if (live) setReady(true);
    };
    const timer = setTimeout(show, Math.max(0, wait - (performance.now() - started.current)));
    void Promise.all(
      key.split("\n").map((source) => {
        const picture = new Image();
        picture.src = source;
        // A picture that fails is not waited for: its card shows without it.
        return picture.decode().catch(() => undefined);
      }),
    ).then(show);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, wait, ready]);
  return ready;
}
