"use client";

import { useEffect, useRef, useState } from "react";
import { useKeptUrl } from "@/hooks/use-kept-url";

/** The least and the most its frame takes: its page says how tall it is, and may say anything. */
const LEAST = 120;
const MOST = 2400;

/**
 * A component with each of its values and states, in a page of the screens' origin, held as a
 * screen's frame is.
 */
export function ComponentGallery({ url, title }: { url: string; title: string }) {
  const src = useKeptUrl(url, new URL(url).searchParams.get("v"));
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(LEAST);
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const said: unknown = event.data?.boardyGallery;
      if (typeof said === "number" && Number.isFinite(said))
        setHeight(Math.min(MOST, Math.max(LEAST, Math.ceil(said))));
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);
  return (
    <iframe
      ref={frame}
      src={src}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      className="block w-full rounded-surface border-0 bg-card"
      style={{ height }}
    />
  );
}
