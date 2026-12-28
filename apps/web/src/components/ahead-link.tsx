"use client";

import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Link } from "@/i18n/navigation";

/** A pointer that only crosses a link asks for nothing. */
const MEANT_MS = 60;
/** Where a browser says nothing of its idle time (Safari), the page has had its first second. */
const SETTLED_MS = 1_000;

/**
 * A link whose page is there before it is pressed: asked whole, its data with it, as the pointer or
 * the focus rests on it; `soon`, for the few links one always takes, once the page has nothing else
 * to do. The router keeps the answer, so a press shows the page with no trip to the server.
 */
export function AheadLink({
  soon = false,
  onPointerEnter,
  onPointerLeave,
  onPointerDown,
  onFocus,
  ...props
}: ComponentProps<typeof Link> & { soon?: boolean }) {
  const [isAhead, setAhead] = useState(false);
  const meant = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(meant.current), []);
  useEffect(() => {
    if (!soon) return;
    const ask = () => setAhead(true);
    if (typeof requestIdleCallback !== "function") {
      const timer = setTimeout(ask, SETTLED_MS);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(ask, { timeout: 3 * SETTLED_MS });
    return () => cancelIdleCallback(idle);
  }, [soon]);
  return (
    <Link
      {...props}
      prefetch={isAhead ? true : null}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        meant.current = setTimeout(() => setAhead(true), MEANT_MS);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        clearTimeout(meant.current);
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        setAhead(true);
      }}
      onFocus={(event) => {
        onFocus?.(event);
        setAhead(true);
      }}
    />
  );
}
