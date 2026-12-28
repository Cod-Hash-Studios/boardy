import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import type { CSSProperties } from "react";

/** A part of a picture, in hundredths of it. */
export interface Area {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** One thing worth taking from a picture: a part of it, shown cut out, or a colour, shown flat. */
export type KeepChoice = { readonly id: string; readonly label: string } & (
  | { readonly area: Area }
  | { readonly swatch: string }
);

/** A picture offered: what it shows, in three sizes, and what it does best. */
export interface LibraryPicture {
  readonly id: string;
  /** What it shows, as one would say it to somebody who cannot see it. */
  readonly title: string;
  /** 320, 640 and 1200 pixels wide: the last is what goes on a board. */
  readonly small: string;
  readonly medium: string;
  readonly large: string;
  readonly width: number;
  readonly height: number;
  /** What it does best, two to four things: told to the agent, which takes what serves (STA-09). */
  readonly keep: readonly KeepChoice[];
  /** The colours of a real one, its ground first. */
  readonly colours?: readonly string[];
  /** Whose page it is, for a real one: said wherever its picture is looked at (LIB-10). */
  readonly credit?: { readonly site: string; readonly url: string; readonly by: string | null };
}

/** The references the API answers, as the wall shows them. */
export const picturesOf = (cards: readonly LibraryCardDTO[]): LibraryPicture[] =>
  cards.map(({ id, title, width, height, keep, pictures, colours, site, url, by }) => ({
    id,
    title,
    small: pictures.small,
    medium: pictures.medium,
    large: pictures.large,
    width,
    height,
    keep,
    colours,
    credit: { site, url, by },
  }));

/** Something that goes with the words, as the field shows it: a picture, or an address. */
export type Picked =
  | {
      readonly kind: "picture";
      readonly id: string;
      readonly title: string;
      /** `null` while its address is read. */
      readonly src: string | null;
      readonly width: number;
      readonly height: number;
    }
  | { readonly kind: "link"; readonly id: string; readonly title: string };

/** "the giant title" at the head of a line. */
export const headed = (label: string): string => label.charAt(0).toUpperCase() + label.slice(1);

/**
 * A picture as the background of a box `ratio` times as wide as it is high, cut to `area`: as wide
 * as the box, its middle in the box's middle, and never past the picture's own edge.
 */
export function cut(
  { src, width, height }: { src: string; width: number; height: number },
  area: Area | undefined,
  ratio: number,
): CSSProperties {
  const image = `url(${JSON.stringify(src)})`;
  if (!area) return { backgroundImage: image, backgroundSize: "cover" };
  // What the box shows of the picture, in shares of it; a tall box is what sets the least width.
  const tall = height / width;
  const wide = Math.min(1, Math.max(area.w / 100, 1e-3));
  const shown = { w: Math.min(wide, ratio * tall), h: 0 };
  shown.h = Math.min(1, shown.w / ratio / tall);
  const at = (middle: number, part: number) =>
    part >= 1 ? 50 : Math.min(100, Math.max(0, ((middle - part / 2) / (1 - part)) * 100));
  const x = at((area.x + area.w / 2) / 100, shown.w);
  const y = at((area.y + area.h / 2) / 100, shown.h);
  return {
    backgroundImage: image,
    backgroundSize: `${(100 / shown.w).toFixed(1)}%`,
    backgroundPosition: `${x.toFixed(1)}% ${y.toFixed(1)}%`,
  };
}
