"use client";

import type { Access } from "@app/types/modules/access/enums";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { BoardControls, BoardView } from "../canvas/board-controls";

/** A screen where the page holds it, in the page's own units. */
export interface SurfaceScreen {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its page's address, signed again at every read; `null` while it has none. */
  url: string | null;
  /** What its page holds: a new one alone is another page. */
  version: string;
}

/** A point of a screen: a share of its width and of its height. */
export interface SurfacePick {
  screenId: string;
  x: number;
  y: number;
}

/**
 * What a layer drawn over the board by another module is given (the threads' pins, which
 * `comments` draws): the page's screens, the view each frame, and the point of a screen a click
 * picks while `picking`. The board's bar holds the layer's two controls: the tool that picks, and
 * the one that opens the layer's `panel`, which shows the `count` the layer tells.
 */
export interface BoardSurface {
  boardId: string;
  projectId: string;
  pageId: string;
  /** What the person may do on the board. */
  access: Access;
  screens: readonly SurfaceScreen[];
  /** A page point `p` shows at `(p + view) × zoom` from the canvas's corner. */
  onView: (tell: (view: BoardView) => void) => () => void;
  /** The layer's panel, opened from the bar. */
  panel: boolean;
  setPanel: (on: boolean) => void;
  /** What the bar's control counts: the layer's open items. */
  setCount: (count: number) => void;
  /** While on, the hand is the tool and a click on a screen is `picked` instead of selecting. */
  picking: boolean;
  setPicking: (on: boolean) => void;
  picked: SurfacePick | null;
  clearPicked: () => void;
  /** Another page of the board, opened as its tab opens it. */
  openPage: (pageId: string) => void;
  /** A screen of this page brought into view. */
  show: (screenId: string) => void;
  /** The person's own agent, ready to draw on this board; `null` for none. */
  agent: SurfaceAgent | null;
  /** Plugs in the agent hosted for them, where there is one to plug in. */
  onPlug?: (() => void) | undefined;
}

/** What a remark is given to, so that its screen changes at once (CMT-17). */
export interface SurfaceAgent {
  name: string;
  mark: ReactNode;
  isBusy: boolean;
  /** Whether it began. */
  ask: (thread: ThreadDTO) => Promise<boolean>;
}

/** The surface of the page open, read from its engine, for the layer the page composes. */
export function Surface({
  engine,
  boardId,
  projectId,
  access,
  panel,
  setPanel,
  setCount,
  picking,
  setPicking,
  openPage,
  agent = null,
  onPlug,
  children,
}: {
  engine: BoardControls;
  boardId: string;
  projectId: string;
  access: Access;
  panel: boolean;
  setPanel: (on: boolean) => void;
  setCount: (count: number) => void;
  picking: boolean;
  setPicking: (on: boolean) => void;
  openPage: (pageId: string) => void;
  agent?: SurfaceAgent | null;
  onPlug?: (() => void) | undefined;
  children: (surface: BoardSurface) => ReactNode;
}) {
  const snapshot = useSyncExternalStore(engine.page.subscribe, engine.page.read, engine.page.read);
  const [picked, setPicked] = useState<SurfacePick | null>(null);
  useEffect(() => {
    if (!picking) return;
    return engine.onClick((at) => {
      // The screen drawn last is the one on top.
      const hit = [...engine.page.read().screens.values()]
        .reverse()
        .find((s) => at.x >= s.x && at.x <= s.x + s.w && at.y >= s.y && at.y <= s.y + s.h);
      if (hit)
        setPicked({ screenId: hit.id, x: (at.x - hit.x) / hit.w, y: (at.y - hit.y) / hit.h });
    });
  }, [engine, picking]);
  // Identities a layer's effects depend on: one per engine, never one per render.
  const onView = useCallback<BoardSurface["onView"]>((tell) => engine.onView(tell), [engine]);
  const clearPicked = useCallback(() => setPicked(null), []);
  const show = useCallback((screenId: string) => engine.show(new Set([screenId])), [engine]);
  return children({
    boardId,
    projectId,
    pageId: snapshot.pageId,
    access,
    screens: [...snapshot.screens.values()],
    onView,
    panel,
    setPanel,
    setCount,
    picking,
    setPicking,
    picked,
    clearPicked,
    openPage,
    show,
    agent,
    onPlug,
  });
}
