"use client";

import { useScreenVersions } from "@app/data/modules/versions/hooks";
import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import type { ScreenVersionDTO } from "@app/types/modules/versions/dto";
import { type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PlayPlace, Standing } from "./play-place";
import { useVersionName } from "./version-name";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The player as `comments`' layer over it is handed it by the page, which reads it by its shape. */
export interface PlaySurface {
  boardId: string;
  screen: { id: string; title: string };
  /** The layer, over the device and the room at its sides. */
  room: { w: number; h: number };
  /** The page's window in it. */
  frame: Box;
  page: Standing;
  /** The moment looked at, in an older version; `null` for now. */
  asOf: string | null;
  /** The version in which a remark's screen last changed before it was resolved, if one says so. */
  doneIn: (thread: {
    createdAt: string;
    resolvedAt: string | null;
  }) => { name: string; isNamed: boolean } | null;
  scrollBy: (dx: number, dy: number) => void;
  onClose: () => void;
}

/**
 * The last version kept in which the screen's file changed between the remark and its end, or the
 * one that was given a name with that same file. Of `versions`, the newest first.
 */
export function versionDone(
  versions: readonly Pick<ScreenVersionDTO, "changed" | "createdAt" | "kind">[],
  { createdAt, resolvedAt }: { createdAt: string; resolvedAt: string | null },
): number {
  if (resolvedAt === null) return -1;
  const changed = versions.findIndex(
    (one) =>
      one.changed &&
      Date.parse(one.createdAt) > Date.parse(createdAt) &&
      Date.parse(one.createdAt) <= Date.parse(resolvedAt),
  );
  for (let at = changed; at >= 0 && (at === changed || !versions[at]?.changed); at--)
    if (versions[at]?.kind === "named") return at;
  return changed;
}

/** Lays the remarks of the screen played over it, and follows its page as it scrolls (PRO-28). */
export function PlayRemarks({
  boardId,
  screen,
  place,
  version,
  onClose,
  children,
}: {
  boardId: string;
  screen: PlayScreenDTO;
  place: PlayPlace;
  version: string | null;
  onClose: () => void;
  children: (surface: PlaySurface) => ReactNode;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<{ room: { w: number; h: number }; frame: Box } | null>(null);
  const page = useSyncExternalStore(place.subscribe, place.read, () => null);
  const held = useSyncExternalStore(
    place.subscribe,
    () => place.window,
    () => null,
  );
  const versions = useScreenVersions(boardId, screen.id).data ?? [];
  const nameOf = useVersionName();
  useLayoutEffect(() => {
    const over = layer.current;
    if (!over || !held) return;
    const measure = () => {
      const [room, frame] = [over.getBoundingClientRect(), held.getBoundingClientRect()];
      setBoxes({
        room: { w: room.width, h: room.height },
        frame: { x: frame.x - room.x, y: frame.y - room.y, w: frame.width, h: frame.height },
      });
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(over);
    seen.observe(held);
    return () => seen.disconnect();
  }, [held]);
  const then = version ? versions.find(({ id }) => id === version) : undefined;
  return (
    <div ref={layer} className="pointer-events-none absolute inset-0">
      {boxes && page && (!version || then)
        ? children({
            boardId,
            screen,
            ...boxes,
            page,
            asOf: then?.createdAt ?? null,
            doneIn: (thread) => {
              const done = versions[versionDone(versions, thread)];
              return done ? { name: nameOf(done), isNamed: done.kind === "named" } : null;
            },
            scrollBy: (dx, dy) =>
              place.scroll?.(Math.max(0, page.x + dx), Math.max(0, page.y + dy)),
            onClose,
          })
        : null}
    </div>
  );
}
