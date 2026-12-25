"use client";

import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { LiveRegion } from "@/components/live-region";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import type { BoardControls } from "../canvas/board-controls";
import type { BoardAct } from "./board-acts";

type Engine = Pick<BoardControls, "page" | "openMinimap">;

export interface MinimapProps {
  /** As the palette offers it too. */
  act: BoardAct;
  engine: Engine;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The page in small under its button, once it was opened (`board-minimap.tsx`). */
export function MinimapPopover({ act, engine, open, onOpenChange }: MinimapProps) {
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Hint label={act.label} side="bottom">
        <PopoverTrigger
          ref={opener}
          className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        >
          <act.icon aria-hidden />
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        // Said, since the button pressed to open it first is gone: this one took its place.
        finalFocus={opener}
        align="end"
        sideOffset={12}
        aria-label={act.label}
        className="w-60 overflow-visible p-0"
      >
        <PageInSmall engine={engine} />
      </PopoverContent>
    </Popover>
  );
}

function PageInSmall({ engine }: { engine: Engine }) {
  const t = useTranslations("boards.minimap");
  const { page } = engine;
  const read = () => page.read();
  const { nodes, screens } = useSyncExternalStore((tell) => page.subscribe(tell), read, read);
  if (nodes.size + screens.size === 0)
    return <p className="p-3 text-muted-foreground">{t("empty")}</p>;
  return <Laid engine={engine} />;
}

function Laid({ engine }: { engine: Engine }) {
  const t = useTranslations("boards.minimap");
  const map = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState<number | null>(null);
  const onStep = useEffectEvent((count: number) => setInView(count));
  useEffect(() => {
    if (!map.current || !canvas.current || !view.current) return;
    const parts = { map: map.current, canvas: canvas.current, view: view.current };
    return engine.openMinimap({ ...parts, onStep: (count) => onStep(count) });
  }, [engine]);
  return (
    <>
      <div
        ref={map}
        role="application"
        aria-label={t("label")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrows move the view, as on the board.
        tabIndex={0}
        className="group relative h-40 cursor-pointer touch-none overflow-hidden rounded-surface outline-none focus-visible:focus-ring focus-visible:ring-ring data-held:cursor-grabbing"
      >
        <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />
        <div
          ref={view}
          data-minimap-view=""
          className="absolute start-0 top-0 cursor-grab rounded-item view-outline group-data-held:cursor-grabbing"
        />
      </div>
      <LiveRegion className="sr-only">
        {inView === null ? "" : t("inView", { count: inView })}
      </LiveRegion>
    </>
  );
}
