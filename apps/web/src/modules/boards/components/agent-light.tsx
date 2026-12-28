"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentMaker } from "@/lib/local-agents";
import type { BoardControls } from "../canvas/board-controls";
import "./ask-bar.css";

/**
 * The light around the screen an agent of this machine writes (BRD-75), in its maker's colour: it
 * comes and goes softly, follows the view, and takes no press.
 */
export function AgentLight({
  engine,
  screenId,
  maker,
}: {
  engine: BoardControls;
  /** None: it goes out where it stands. */
  screenId: string | null;
  maker: AgentMaker;
}) {
  const light = useRef<HTMLDivElement>(null);
  const [last, setLast] = useState(screenId);
  if (screenId && screenId !== last) setLast(screenId);
  useEffect(() => {
    const element = light.current;
    if (!element || !last) return;
    let view = engine.view();
    const place = () => {
      const screen = engine.page.read().screens.get(last);
      element.hidden = !screen;
      if (!screen) return;
      const { x, y, zoom } = view;
      element.style.translate = `${(screen.x + x) * zoom}px ${(screen.y + y) * zoom}px`;
      element.style.width = `${screen.w * zoom}px`;
      element.style.height = `${screen.h * zoom}px`;
    };
    const stops = [
      engine.onView((next) => {
        view = next;
        place();
      }),
      engine.page.subscribe(place),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [engine, last]);
  if (!last) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div
        key={last}
        ref={light}
        data-agent={maker}
        data-on={screenId ? "" : undefined}
        className="agent-light agent-halo"
      />
    </div>
  );
}
