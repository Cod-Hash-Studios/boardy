"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Below Tailwind's `md`. */
const PHONE = "(width < 48rem)";
/**
 * The same, but for a computer's narrow window: a page zoomed to 200 % is half as wide, and who
 * needs it so still arranges the board (WCAG 1.4.4).
 */
const HANDHELD = "(width < 40rem), (width < 48rem) and (pointer: coarse)";

/** A phone however it is held: on its side it is as wide as a small computer's window, and short. */
const HANDSET = `${PHONE}, (height < 30rem) and (pointer: coarse)`;

/** Whether the window answers a query, `null` while the server renders and the page hydrates. */
function useMedia(media: string): boolean | null {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const query = window.matchMedia(media);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    [media],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(media).matches,
    () => null,
  );
}

/**
 * The phone or the computer, `null` while the server renders and the page hydrates: the board's
 * phone is a list, not a canvas, so the engine must never start loading on one (BRD-09).
 */
export function useScreen(): "phone" | "computer" | null {
  const isPhone = useMedia(HANDHELD);
  return isPhone === null ? null : isPhone ? "phone" : "computer";
}

/** Whether a board has room for its prototype beside it (PRO-27), `null` until the browser says. */
export const useHasRoomBeside = (): boolean | null => useMedia("(width >= 64rem)");

/** The server render reads `false`, which is safe as what depends on it opens only after a person acts. */
export const useIsPhone = (): boolean => useMedia(PHONE) === true;

/** Whether what is shown is on a phone, upright or on its side; `false` on the server, as `useIsPhone`. */
export const useIsHandset = (): boolean => useMedia(HANDSET) === true;
