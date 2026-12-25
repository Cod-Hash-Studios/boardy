"use client";

import { useEffect, useEffectEvent, useRef } from "react";

/**
 * Runs `act` once for each value `key` takes, after the render that gave it.
 * `<StrictMode>` runs an effect, its cleanup, then the effect again, as a remount would: an act that
 * no cleanup undoes — a count, a navigation, a read whose answer decides once — must not happen twice.
 * An act a cleanup undoes, such as a subscription, is a plain `useEffect`.
 *
 *   useOncePer(pathname, (pathname) => countView(pathname))
 */
export function useOncePer<K>(key: K, act: (key: K) => void): void {
  const done = useRef<{ key: K } | null>(null);
  const run = useEffectEvent(act);
  useEffect(() => {
    if (done.current && Object.is(done.current.key, key)) return;
    done.current = { key };
    run(key);
  }, [key]);
}
