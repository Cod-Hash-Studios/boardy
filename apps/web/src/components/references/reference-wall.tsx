"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LibraryPicture } from "./picture";
import "./references.css";

/** The columns a wide window shows; a narrower one lets the same pictures run in fewer. */
const COLUMNS = 5;

/** Each picture under the shortest column so far, so none ends far above its neighbours. */
function columnsOf(pictures: readonly LibraryPicture[]): LibraryPicture[][] {
  const columns = Array.from({ length: COLUMNS }, () => ({
    height: 0,
    pictures: [] as LibraryPicture[],
  }));
  for (const picture of pictures) {
    const shortest = columns.reduce((least, one) => (one.height < least.height ? one : least));
    shortest.pictures.push(picture);
    shortest.height += picture.height / picture.width;
  }
  return columns.map((column) => column.pictures);
}

/**
 * The pictures to start from, close together and wider than the window, as pages pinned to a wall.
 * Pressing one attaches it, whole; pressed again, it is taken back.
 */
export function ReferenceWall({
  pictures,
  chosen,
  onPress,
  label,
}: {
  pictures: readonly LibraryPicture[];
  /** The pictures attached, by their ids. */
  chosen: ReadonlySet<string>;
  onPress: (picture: LibraryPicture) => void;
  label: string;
}) {
  return (
    <section aria-label={label} className="wall">
      {columnsOf(pictures).map((column) => (
        <div key={column[0]?.id} className="wall-column">
          {column.map((picture) => {
            const isChosen = chosen.has(picture.id);
            return (
              <button
                key={picture.id}
                type="button"
                aria-pressed={isChosen}
                className={cn(
                  "wall-picture focus-visible:focus-ring focus-visible:ring-ring",
                  isChosen && "choice-ring outline-info",
                )}
                style={{ aspectRatio: `${picture.width} / ${picture.height}` }}
                onClick={() => onPress(picture)}
              >
                {/* biome-ignore lint/performance/noImgElement: drawn at its two sizes already, which the optimiser would only store again. */}
                <img
                  src={picture.small}
                  srcSet={`${picture.small} 320w, ${picture.medium} 640w`}
                  sizes="(width >= 64rem) 20vw, (width >= 40rem) 33vw, 50vw"
                  alt={picture.title}
                  width={picture.width}
                  height={picture.height}
                  loading="lazy"
                  decoding="async"
                />
                {isChosen && (
                  <span aria-hidden="true" className="wall-chosen">
                    <Check />
                  </span>
                )}
                {picture.credit && (
                  <span aria-hidden="true" className="wall-site">
                    {picture.credit.site}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </section>
  );
}
