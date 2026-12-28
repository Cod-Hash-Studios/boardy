import type { BoardCardDTO } from "@app/types/modules/boards/dto";
import type { CSSProperties } from "react";

type Cover = NonNullable<BoardCardDTO["covers"]>[number];

/** Drawn for a hand: narrower than a tablet. */
const isHeld = ({ w }: Cover) => w < 600;

/** Where a screen lies on the card, in hundredths of its width and of its height, the last over the rest. */
interface Laid {
  cover: Cover;
  left: number;
  top: number;
  width: number;
}

/**
 * The screens as one would lay them on a table: a computer's across the card, the one before it
 * showing behind, a phone standing at its side; phones alone, side by side. Each runs past the
 * card's foot, as a page does.
 */
export function laidOf(covers: readonly Cover[]): Laid[] {
  const held = covers.filter(isHeld);
  const wide = covers.filter((cover) => !isHeld(cover));
  const [front, behind] = wide;
  if (front)
    return [
      ...(behind ? [{ cover: behind, left: 13, top: 8, width: 74 }] : []),
      { cover: front, left: 7, top: behind ? 17 : 12, width: 86 },
      ...held.slice(0, 1).map((cover) => ({ cover, left: 74, top: 34, width: 19 })),
    ];
  const [middle, left, right] = held;
  if (!middle) return [];
  if (!left) return [{ cover: middle, left: 34, top: 12, width: 32 }];
  if (!right)
    return [
      { cover: left, left: 52, top: 22, width: 28 },
      { cover: middle, left: 20, top: 12, width: 28 },
    ];
  return [
    { cover: left, left: 9, top: 22, width: 25 },
    { cover: right, left: 66, top: 22, width: 25 },
    { cover: middle, left: 36, top: 11, width: 28 },
  ];
}

/** A board's own screens on its card (PRJ-08), the last written first. */
export function BoardCover({ covers, name }: { covers: readonly Cover[]; name: string }) {
  return (
    <span role="img" aria-label={name} className="board-cover">
      {laidOf(covers).map(({ cover, left, top, width }) => (
        // biome-ignore lint/performance/noImgElement: a short-lived signed address of `screens`, which an optimiser would cache past its life.
        <img
          key={cover.url}
          src={cover.url}
          alt=""
          width={cover.w}
          height={cover.h}
          decoding="async"
          data-held={isHeld(cover) || undefined}
          className="board-cover-screen"
          style={{ left: `${left}%`, top: `${top}%`, width: `${width}%` } satisfies CSSProperties}
        />
      ))}
    </span>
  );
}
