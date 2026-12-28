import type { CSSProperties } from "react";
import type { LibraryPicture } from "./picture";
import "./orbit.css";

/** Two turns around the middle: the near one, large, and one further off, small and pale. */
const TURNS = [
  { name: "near", from: 0.03, shown: 9 },
  { name: "far", from: 0.075, shown: 8 },
] as const;

/**
 * Pictures of what is made here, around the one thing a page asks (sign-in, the start's first page).
 * They come to their places as the page opens, then rest: nothing turns beside a field. Said to no
 * one, since they say nothing the page does not.
 */
export function Orbit({ pictures }: { pictures: readonly LibraryPicture[] }) {
  let taken = 0;
  return (
    <div aria-hidden="true" className="orbit">
      {TURNS.map(({ name, from, shown }) => {
        const held = pictures.slice(taken, taken + shown);
        taken += shown;
        return held.map((picture, n) => {
          const at = (from + n / held.length) % 1;
          return (
            // biome-ignore lint/performance/noImgElement: drawn at its two sizes already, which the optimiser would only store again.
            <img
              key={picture.id}
              src={picture.small}
              srcSet={`${picture.small} 320w, ${picture.medium} 640w`}
              sizes="13.5rem"
              alt=""
              width={picture.width}
              height={picture.height}
              decoding="async"
              className="orbit-picture"
              data-turn={name}
              data-beside={Math.abs(Math.cos(at * 2 * Math.PI)) > 0.8 || undefined}
              style={
                {
                  "--at": `${(at * 100).toFixed(2)}%`,
                  "--lean": `${(Math.cos(at * 2 * Math.PI) * 11).toFixed(1)}deg`,
                  "--n": n,
                } as CSSProperties
              }
            />
          );
        });
      })}
    </div>
  );
}
