"use client";

import { useLayoutEffect, useRef, useState } from "react";

/** The room the element it is given has, `null` until it was measured. */
export function useRoom() {
  const holder = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const element = holder.current;
    if (!element) return;
    const seen = new ResizeObserver(() =>
      setRoom({ w: element.clientWidth, h: element.clientHeight }),
    );
    seen.observe(element);
    return () => seen.disconnect();
  }, []);
  return [holder, room] as const;
}
