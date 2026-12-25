"use client";

import * as React from "react";
import { Spinner } from "@/components/ui/spinner";

/** How long a wait runs before its spinner shows, and how long a spinner shown stays (the owner, 2026-11-27). */
export const SPINNER_DELAY_MS = 150;
export const SPINNER_MIN_MS = 400;

/**
 * Whether a busy control shows its spinner: not for a wait shorter than
 * `SPINNER_DELAY_MS`, which a flash would only make look slower, and, once
 * shown, for `SPINNER_MIN_MS` at least, so it never blinks.
 */
export function useSpinner(busy: boolean): boolean {
  const [shown, setShown] = React.useState(false);
  const since = React.useRef(0);
  React.useEffect(() => {
    if (busy && !shown) {
      const timer = setTimeout(() => {
        since.current = Date.now();
        setShown(true);
      }, SPINNER_DELAY_MS);
      return () => clearTimeout(timer);
    }
    if (!busy && shown) {
      const timer = setTimeout(
        () => setShown(false),
        Math.max(0, SPINNER_MIN_MS - (Date.now() - since.current)),
      );
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [busy, shown]);
  return shown;
}

/**
 * A busy control's content: its spinner once `useSpinner()` shows it, before
 * the label, or in place of an icon size's glyph, the label then kept for a
 * screen reader alone.
 */
export function Pending({
  busy,
  icon,
  children,
}: {
  busy: boolean;
  icon: boolean;
  children: React.ReactNode;
}) {
  const spinning = useSpinner(busy);
  if (!spinning) return children;
  if (icon)
    return (
      <>
        <Spinner />
        <span className="sr-only">{children}</span>
      </>
    );
  return (
    <>
      <Spinner />
      {children}
    </>
  );
}
