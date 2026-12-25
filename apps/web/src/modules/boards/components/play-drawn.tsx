import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import { useRoom } from "@/hooks/use-room";
import { cn } from "@/lib/utils";
import { fillsWindow, windowIn } from "./play-journeys";
import { Moving, type Played, PlayWindow, usePlayed } from "./play-window";

/** The ground left around a hand's screen run in a computer's window, both sides added. */
const AROUND = 32;

/** The screen run over the whole window (PRO-07), one drawn for a hand in the middle of a wider one. */
export function PlayWhole({ played }: { played: Played }) {
  const { onReady, onGone, ...shown } = usePlayed(played);
  const [holder, room] = useRoom();
  const { w, h } = room ?? { w: 0, h: 0 };
  const windowOf = (screen: PlayScreenDTO) =>
    fillsWindow(screen.w, w)
      ? { w, h, scale: 1 }
      : windowIn(screen, { w: w - AROUND, h: h - AROUND });
  const fills = fillsWindow(shown.on.w, w);
  return (
    <div
      ref={holder}
      className={cn("grid size-full place-content-center overflow-hidden", !room && "invisible")}
    >
      <Moving whole={fills}>
        <PlayWindow
          {...shown}
          played={played}
          onReady={(id) => onReady(0, id)}
          onGone={(id) => onGone(0, id)}
          sizeOf={windowOf}
          scale={windowOf(shown.on).scale}
          square={fills}
          run
        />
      </Moving>
    </div>
  );
}

/**
 * The screen in a window of the size it was drawn at, made smaller where the room is, always whole: what
 * it lays at its foot is in sight, and a longer page scrolls in it as in a browser (PRO-04).
 */
export function PlayDrawn({ played }: { played: Played }) {
  const { onReady, onGone, ...shown } = usePlayed(played);
  const [holder, room] = useRoom();
  const windowOf = (screen: PlayScreenDTO) =>
    windowIn(screen, room ?? { w: screen.w, h: screen.frameH });
  return (
    <div
      ref={holder}
      className={cn(
        "grid min-h-0 w-full min-w-0 flex-1 place-content-center overflow-hidden",
        !room && "invisible",
      )}
    >
      <Moving>
        <section aria-label={shown.on.title} className="rounded-surface bg-card">
          <PlayWindow
            {...shown}
            played={played}
            onReady={(id) => onReady(0, id)}
            onGone={(id) => onGone(0, id)}
            sizeOf={windowOf}
            scale={windowOf(shown.on).scale}
            run={false}
          />
        </section>
      </Moving>
    </div>
  );
}
