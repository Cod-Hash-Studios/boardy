import { useRoom } from "@/hooks/use-room";
import type { Frame, Framed } from "./board-proposals";
import type { Place, PlacedScreen } from "./places";

/** A place's screens one under the other, each as `pageFor` makes it. */
export function Pages({
  place,
  pageFor,
  frame,
}: {
  place: Place;
  pageFor: (screen: PlacedScreen) => Framed | null;
  frame: Frame;
}) {
  return (
    <div className="flex flex-col gap-4">
      {place.screens.map((screen) => (
        // Never larger than it is: a phone's page stays a phone's.
        <div key={screen.id} style={{ maxWidth: screen.w }}>
          <Page page={pageFor(screen)} w={screen.w} h={screen.h} frame={frame} />
        </div>
      ))}
    </div>
  );
}

/** How wide a place's pages are at most, for what stands in the middle of a room of its own. */
export const widest = (place: Place) => Math.max(...place.screens.map((screen) => screen.w));

/** A page drawn whole, scaled to the width it is given. */
export function Page({
  page,
  w,
  h,
  frame,
}: {
  page: Framed | null;
  w: number;
  h: number;
  frame: Frame;
}) {
  const [holder, room] = useRoom();
  const scale = (room?.w ?? 0) / w;
  return (
    <div
      ref={holder}
      inert
      className="shrink-0 overflow-hidden rounded-surface bg-muted"
      style={{ aspectRatio: `${w} / ${h}` }}
    >
      {page
        ? frame(page, {
            width: w,
            height: h,
            transform: `scale(${scale})`,
            transformOrigin: "0 0",
          })
        : null}
    </div>
  );
}

/** The top of a page, small, filling a box of `w` by `h`. */
export function Thumb({ page, w, h, frame }: { page: Framed; w: number; h: number; frame: Frame }) {
  return (
    <div
      inert
      className="shrink-0 overflow-hidden rounded-item bg-muted"
      style={{ width: w, height: h }}
    >
      {frame(page, {
        width: page.w,
        height: (h * page.w) / w,
        transform: `scale(${w / page.w})`,
        transformOrigin: "0 0",
      })}
    </div>
  );
}
