"use client";

import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import { Maximize2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { glide } from "@/lib/glide";
import { wallOf } from "../lib/laid";

/** The first row or two, asked for at once; the rest as it is scrolled to. */
const FIRST = 8;

interface Standing {
  readonly card: LibraryCardDTO;
  readonly place: CSSProperties | undefined;
  /** Out of the last answer: it keeps its place while it fades, then waits unseen. */
  readonly isGone: boolean;
}

/** The pictures on the wall, those of the last answer first, in its order. */
function standingOf(cards: readonly LibraryCardDTO[], before: readonly Standing[]) {
  const { wall, places } = wallOf(cards);
  const held = new Set(cards.map(({ id }) => id));
  const all: Standing[] = [
    ...cards.map((card, at) => ({ card, place: places[at], isGone: false })),
    ...before.flatMap((one) => (held.has(one.card.id) ? [] : [{ ...one, isGone: true }])),
  ];
  return { cards, wall, all };
}

/**
 * The references, each whole at its own shape, nothing written over them at rest. Asked otherwise,
 * those that stay glide to their new place and the others fade where they stood.
 */
export function Wall({
  cards,
  wearing,
  onOpen,
  onStart,
}: {
  cards: readonly LibraryCardDTO[];
  /** The one that grows into the reference opened, or comes back from it. */
  wearing: string | null;
  onOpen: (card: LibraryCardDTO) => void;
  /** Absent for who may make nothing. */
  onStart?: ((card: LibraryCardDTO) => void) | undefined;
}) {
  const t = useTranslations("library");
  const [standing, setStanding] = useState(() => standingOf(cards, []));
  if (standing.cards !== cards) setStanding(standingOf(cards, standing.all));
  const list = useRef<HTMLUListElement>(null);
  useGlide(list, standing.all);
  return (
    <div className="wall-room">
      <ul ref={list} aria-label={t("wall")} className="wall-whole" style={standing.wall}>
        {standing.all.map(({ card, place, isGone }, at) => (
          <li
            key={card.id}
            data-reference={card.id}
            data-gone={isGone || undefined}
            data-held={card.device === "phone" || undefined}
            className="whole"
            style={place}
          >
            <button
              type="button"
              aria-label={card.title}
              className="whole-picture focus-visible:focus-ring focus-visible:ring-ring"
              style={{ backgroundColor: card.colours[0] }}
              data-wearing={wearing === card.id || undefined}
              onClick={() => onOpen(card)}
            >
              {/* biome-ignore lint/performance/noImgElement: drawn at its sizes already, which the optimiser would only store again. */}
              <img
                src={card.pictures.medium}
                alt=""
                width={card.width}
                height={card.height}
                loading={at < FIRST ? "eager" : "lazy"}
                decoding="async"
                draggable={false}
              />
            </button>
            <div className="whole-said">
              <span className="whole-site">{card.site}</span>
              <Hint label={t("open")}>
                <Button size="icon-sm" className="whole-act" onClick={() => onOpen(card)}>
                  <Maximize2 aria-hidden />
                </Button>
              </Hint>
              {onStart && (
                <Button size="sm" className="whole-act" onClick={() => onStart(card)}>
                  {t("start")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Stood {
  x: number;
  y: number;
  isGone: boolean;
}

/** Where each picture stands, whatever it is drawn at meanwhile. */
const read = (element: HTMLUListElement) =>
  new Map(
    [...element.children].flatMap((child): [string, Stood][] => {
      if (!(child instanceof HTMLElement)) return [];
      const { reference = "", gone } = child.dataset;
      return [[reference, { x: child.offsetLeft, y: child.offsetTop, isGone: gone !== undefined }]];
    }),
  );

/** Plays what changed between two walls: a place taken from where the picture is, even on its way. */
function useGlide(list: { readonly current: HTMLUListElement | null }, all: readonly Standing[]) {
  const stood = useRef<ReadonlyMap<string, Stood> | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a wall laid otherwise is what is played.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const before = stood.current;
    const now = read(element);
    stood.current = now;
    if (!before) return;
    const top = element.getBoundingClientRect().top;
    const isSeen = ({ y }: Stood, height: number) =>
      top + y < window.innerHeight && top + y + height > 0;
    for (const child of element.children) {
      if (!(child instanceof HTMLElement)) continue;
      const id = child.dataset.reference ?? "";
      const [from, to] = [before.get(id), now.get(id)];
      if (!to) continue;
      const high = child.offsetHeight;
      const wasThere = from && !from.isGone;
      if (to.isGone) {
        if (wasThere && isSeen(from, high))
          glide(
            child,
            [
              { opacity: 1, visibility: "visible" },
              { opacity: 0, visibility: "visible" },
            ],
            "fade",
          );
        continue;
      }
      if (!wasThere) {
        if (isSeen(to, high)) glide(child, [{ opacity: 0 }, { opacity: 1 }], "fade");
        continue;
      }
      // Where it was drawn last: its place then, and what was left of its way to it.
      const running = child.getAnimations();
      const [left = 0, up = 0] =
        running.length > 0 ? (getComputedStyle(child).translate.match(/-?[\d.]+/g) ?? []) : [];
      const x = from.x + Number(left) - to.x;
      const y = from.y + Number(up) - to.y;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      for (const one of running) one.cancel();
      if (isSeen(from, high) || isSeen(to, high))
        glide(child, [{ translate: `${x}px ${y}px` }, { translate: "0px 0px" }], "move");
    }
  }, [all]);

  // A window resized lays the wall otherwise with nothing asked: the next change starts from there.
  useEffect(() => {
    const element = list.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      stood.current = read(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [list]);
}
