"use client";

import { useEffect, useRef, useState } from "react";
import { useKeptUrl } from "@/hooks/use-kept-url";
import { cn } from "@/lib/utils";

/** What it is drawn in: a page wide enough for a bar or a card, five times as wide as the least tile. */
const PAGE = { w: 640, h: 520 };
const TILE = { w: 128, h: 104 };
const MARGIN = 12;

/** As large as its tile holds, never larger than it is; the page covers the tile whatever it says. */
function scaleOf(said: unknown, tile: number): number | null {
  if (!Array.isArray(said)) return null;
  const [w, h] = said.map(Number);
  if (!w || !h || !(w > 0) || !(h > 0)) return null;
  const fits = Math.min((tile - MARGIN) / w, (TILE.h - MARGIN) / h, 1);
  return Math.max(fits, tile / PAGE.w);
}

/**
 * A component at rest, small: the page that shows its variants, at `#alone`, in the screens'
 * origin and held as a screen's frame is. Laid once it comes in view, and only looked at.
 */
export function ComponentThumb({ url, title }: { url: string; title: string }) {
  const src = useKeptUrl(url, new URL(url).searchParams.get("v"));
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState<number | null>(null);
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const tile = frame.current.parentElement?.clientWidth || TILE.w;
      const next = scaleOf(event.data?.boardyCell, tile);
      if (next !== null) setScale(next);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);
  return (
    <div inert className="relative h-26 w-full overflow-hidden rounded-control bg-muted">
      <iframe
        ref={frame}
        src={`${src}#alone`}
        title={title}
        loading="lazy"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className={cn(
          "absolute top-1/2 left-1/2 block border-0 transition-opacity duration-(--duration-fast)",
          scale === null && "opacity-0",
        )}
        style={{
          width: PAGE.w,
          height: PAGE.h,
          transform: `translate(-50%, -50%) scale(${scale ?? 1})`,
        }}
      />
    </div>
  );
}
