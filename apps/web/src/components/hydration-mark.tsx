"use client";

import { useEffect } from "react";

/**
 * Marks `<html data-hydrated>` once the root listens, for the e2e `waitForHydration()`.
 * A click before then is lost. A Suspense boundary may still be server HTML, and an event
 * there is dropped if hydrating it suspends.
 */
export function HydrationMark() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "true";
  }, []);
  return null;
}
