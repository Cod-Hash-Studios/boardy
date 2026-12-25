"use client";

import { useCaptureBoardPreview } from "@app/data/modules/screens/hooks";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { SECOND } from "@app/utils/time";
import { useEffect, useEffectEvent } from "react";
import type { BoardControls } from "../canvas/board-controls";
import type { PageStore } from "../engine/page-store";

/** How long the page stays as it is before it is captured, and the longest it goes uncaptured while it keeps changing. */
const CALM_MS = 4 * SECOND;
const LATEST_MS = 30 * SECOND;

const encoded = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * PRJ-08: a board's card shows its first page as this browser draws it, not a drawing made after
 * it. Captured once the page has stayed as it is a few seconds, as it opens and after each change,
 * and as the person leaves it or hides the tab; sent quietly, by who edits the board alone. A page no browser was on when it changed is drawn by the worker instead.
 */
export function useBoardCapture(
  engine: BoardControls | null,
  store: PageStore,
  boardId: string,
  on: boolean,
): void {
  const capture = useCaptureBoardPreview();
  const send = useEffectEvent(async (from: BoardControls) => {
    const canvas = await from.capture(SCREEN_LIMITS.previewSide);
    if (!canvas) return;
    // WebP where the browser encodes it; a browser that answers a PNG, or a page too rich for its
    // bound, sends a JPEG.
    let picture = await encoded(canvas, "image/webp", 0.82);
    if (!picture || picture.type !== "image/webp" || picture.size > SCREEN_LIMITS.previewBytes)
      picture = await encoded(canvas, "image/jpeg", 0.8);
    if (!picture || picture.size > SCREEN_LIMITS.previewBytes) return;
    capture.mutate({ boardId, picture });
  });
  useEffect(() => {
    if (!on || !engine) return;
    let calm: ReturnType<typeof setTimeout> | null = null;
    let latest: ReturnType<typeof setTimeout> | null = null;
    const due = () => calm !== null || latest !== null;
    const go = () => {
      if (calm) clearTimeout(calm);
      if (latest) clearTimeout(latest);
      calm = null;
      latest = null;
      void send(engine);
    };
    const changed = () => {
      if (calm) clearTimeout(calm);
      calm = setTimeout(go, CALM_MS);
      latest ??= setTimeout(go, LATEST_MS);
    };
    // The page as it opens: its card may show a drawing of the worker's, or an older capture.
    changed();
    const offStore = store.subscribe(changed);
    const hidden = () => {
      if (document.visibilityState === "hidden" && due()) go();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      offStore();
      document.removeEventListener("visibilitychange", hidden);
      // Leaving with a change not captured yet: captured now, the engine read before it goes.
      if (due()) go();
    };
  }, [on, engine, store]);
}
