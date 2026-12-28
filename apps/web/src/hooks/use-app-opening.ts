"use client";

import { useEffect, useRef, useState } from "react";
import { type AppOpening, watchOpening } from "@/lib/app-opening";

/** Closes the tab where the browser lets a page: one opened from elsewhere, that led nowhere else. */
function closeTab(): void {
  if (window.history.length === 1) window.close();
}

/**
 * For a page that calls the desktop app: `call()` as it does, `state` what is known of the app since.
 * Once the app surely has the page, the tab closes by itself; where it may not, the page says so.
 */
export function useAppOpening(watch = watchOpening, close = closeTab) {
  const [state, setState] = useState<AppOpening | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const call = () => {
    stop.current?.();
    setState(null);
    stop.current = watch((now) => {
      setState(now);
      if (now === "opened") close();
    });
  };
  /** The person goes on in the browser: the tab is theirs. */
  const stay = () => {
    stop.current?.();
    setState(null);
  };
  return { state, call, stay };
}
