import { Check } from "lucide-react";
import type { LibraryPicture } from "./picture";
import "./references.css";

/**
 * A row of pictures, each whole at the row's height, that runs past the page's edge. `chosen` says it
 * is one to press and press again; without it, a press opens something.
 */
export function Shelf({
  pictures,
  chosen,
  onPress,
}: {
  pictures: readonly LibraryPicture[];
  chosen?: ReadonlySet<string>;
  /** The picture as it is drawn comes with it, for what flies from there. */
  onPress: (picture: LibraryPicture, drawn: HTMLImageElement | null) => void;
}) {
  return (
    <ul
      className="shelf"
      data-tall={pictures.every(({ width, height }) => height > width) || undefined}
    >
      {pictures.map((picture) => {
        const isChosen = chosen?.has(picture.id);
        return (
          <li key={picture.id}>
            <button
              type="button"
              aria-pressed={isChosen}
              aria-label={picture.title}
              className="shelf-picture focus-visible:focus-ring focus-visible:ring-ring"
              style={{ aspectRatio: `${picture.width} / ${picture.height}` }}
              onClick={({ currentTarget }) => onPress(picture, currentTarget.querySelector("img"))}
            >
              {/* biome-ignore lint/performance/noImgElement: drawn at its two sizes already, which the optimiser would only store again. */}
              <img
                src={picture.small}
                srcSet={`${picture.small} 320w, ${picture.medium} 640w`}
                sizes="16rem"
                alt=""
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
            </button>
          </li>
        );
      })}
    </ul>
  );
}
