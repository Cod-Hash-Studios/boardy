"use client";

import { useCallback } from "react";

/** Marks the region `ConfirmAction` focuses once its trigger's row is gone. */
export const REMOVAL_REGION = "data-removal-focus";

/**
 * Catches the focus when a row's control removes its own row, which would drop it to `<body>`.
 * Spread the props on the element that holds the rows and outlives the last one.
 * It works whether the row goes optimistically or after a refetch.
 */
export function useRemovalFocus() {
  const ref = useCallback((region: HTMLElement | null) => {
    if (!region) return;
    let last: Element | null = null;
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target !== region) last = event.target;
    };
    const observer = new MutationObserver(() => {
      const focused = document.activeElement;
      const lost = !focused || focused === document.body || !focused.isConnected;
      if (last && !last.isConnected && lost) {
        last = null;
        region.focus();
      }
    });
    region.addEventListener("focusin", onFocusIn);
    observer.observe(region, { childList: true, subtree: true });
    return () => {
      region.removeEventListener("focusin", onFocusIn);
      observer.disconnect();
    };
  }, []);
  return {
    ref,
    tabIndex: -1,
    [REMOVAL_REGION]: "",
    className: "rounded-control outline-none focus-visible:focus-ring focus-visible:ring-ring",
  } as const;
}
