"use client";

import { type ComponentType, useEffect, useSyncExternalStore } from "react";

/** What loads a part before it is first shown. */
export interface Loads {
  load: () => void;
}

/** A part loaded on first use, and whether it has loaded. */
export type LoadablePart<P extends object> = ComponentType<P> & Loads & { loaded: () => boolean };

/**
 * A part of a page loaded on first use, which a failed load never takes past itself. `next/dynamic`
 * and `React.lazy` throw a failed chunk to the nearest boundary, the locale's, which replaces the
 * whole board: a person cut from the network who selects a screen would lose the page they work on.
 * Here the part is absent, or its stand-in shows, until it loads; a failed load is tried again once
 * the browser is back online, or the next time the part is asked for. Online, a failed load is a
 * fault (a chunk gone after a deploy, a module that throws): reported, the part still absent.
 * Client-side only, as `ssr: false`: the server renders the stand-in.
 */
export function loadable<P extends object>(
  load: () => Promise<ComponentType<P>>,
  fallback: ComponentType<P> | null = null,
): LoadablePart<P> {
  let loaded: ComponentType<P> | null = null;
  let pending = false;
  const listeners = new Set<() => void>();
  const start = () => {
    if (loaded || pending) return;
    pending = true;
    load().then(
      (component) => {
        loaded = component;
        pending = false;
        for (const listener of listeners) listener();
      },
      (error: unknown) => {
        pending = false;
        // Online, a fault: reported, tried again the next time the part is asked for. Offline, the
        // network's: tried again as it comes back.
        if (navigator.onLine) reportError(error);
        else window.addEventListener("online", start, { once: true });
      },
    );
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const read = () => loaded;
  const none = () => null;

  // biome-ignore lint/correctness/noComponentHookFactories: called once per part at a module's top, as `next/dynamic` is: one component a part.
  function Loadable(props: P) {
    const Shown = useSyncExternalStore(subscribe, read, none) ?? fallback;
    useEffect(start, []);
    return Shown ? <Shown {...props} /> : null;
  }
  return Object.assign(Loadable, { load: start, loaded: () => loaded !== null });
}

/** Safari has no idle callback: a part there waits this long after the one before. */
const NO_IDLE_MS = 200;

/**
 * Loads parts about to be asked for, one each time the browser has nothing to do, so that the first
 * press of each waits for no network. Returns what stops the ones left.
 */
export function loadWhenIdle(parts: readonly Loads[]): () => void {
  const idles = "requestIdleCallback" in window;
  let waiting = 0;
  const next = (at: number) => {
    const part = parts[at];
    if (!part) return;
    const go = () => {
      part.load();
      next(at + 1);
    };
    waiting = idles ? window.requestIdleCallback(go) : window.setTimeout(go, NO_IDLE_MS);
  };
  next(0);
  return () => (idles ? window.cancelIdleCallback(waiting) : window.clearTimeout(waiting));
}
