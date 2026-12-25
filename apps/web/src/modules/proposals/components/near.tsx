import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import type { Frame } from "./board-proposals";

/** How far out of sight a page is already drawn, so scrolling to it finds it there. */
const AHEAD = "400px";

/** Room for a page, drawn only while it is in sight or near: each is a live document. */
function Near({ style, children }: { style: CSSProperties; children: ReactNode }) {
  const holder = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!holder.current) return;
    const seen = new IntersectionObserver(
      (entries) => setNear(entries.at(-1)?.isIntersecting ?? false),
      { rootMargin: AHEAD, scrollMargin: AHEAD },
    );
    seen.observe(holder.current);
    return () => seen.disconnect();
  }, []);
  return (
    <div ref={holder} style={style}>
      {near ? children : null}
    </div>
  );
}

export const whenNear =
  (frame: Frame): Frame =>
  (page, style) => <Near style={style}>{frame(page, { width: "100%", height: "100%" })}</Near>;
