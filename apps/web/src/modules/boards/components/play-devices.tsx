import { useTranslations } from "next-intl";
import { useIsPhone } from "@/hooks/use-is-phone";
import { useRoom } from "@/hooks/use-room";
import { cn } from "@/lib/utils";
import { DEVICE_GAP, type DeviceId, displayOf, scaleIn } from "./play-view";
import { Moving, type Played, PlayWindow, usePlayed } from "./play-window";

/** The line under a device that names it, when there are several. */
const NAME_HEIGHT = 28;

/**
 * A screen run in a device (PRO-08), or shown in several side by side (PRO-10): each page has its
 * device's own display for window, so what it lays by the window's size is what the device shows.
 * Drawn smaller where the room is, and always whole: a page cut by what holds it is told that its own
 * sections are out of sight. Side by side, the pages are held as in the prototype: none takes the
 * pointer nor starts its sound over the others. On a phone they stand one under the other.
 */
export function PlayDevices({
  played,
  devices,
  turned,
}: {
  played: Played;
  devices: readonly DeviceId[];
  turned: boolean;
}) {
  const t = useTranslations("boards.play.devices");
  const [holder, room] = useRoom();
  const several = devices.length > 1;
  const { onReady, onGone, ...shown } = usePlayed(played, devices.length);
  const stacked = useIsPhone() && several;
  const displays = devices.map((id) => ({ id, ...displayOf(id, turned) }));
  const { w, h } = room ?? { w: 0, h: 0 };
  const together = scaleIn(displays, { w, h: several ? h - NAME_HEIGHT : h });
  return (
    <div
      ref={holder}
      className={cn(
        // Their casing is dark whatever the theme.
        "dark min-h-0 w-full min-w-0 flex-1",
        stacked
          ? "flex flex-col items-center overflow-y-auto"
          : "grid grid-flow-col content-center items-end justify-center overflow-hidden",
        !room && "invisible",
      )}
      style={{ gap: DEVICE_GAP }}
    >
      {displays.map((display, index) => {
        const scale = stacked ? scaleIn([display], { w, h: Number.POSITIVE_INFINITY }) : together;
        return (
          <div key={display.id} className="shrink-0">
            <div className="rounded-window bg-secondary p-2">
              <Moving>
                <PlayWindow
                  {...shown}
                  played={played}
                  onReady={(id) => onReady(index, id)}
                  onGone={(id) => onGone(index, id)}
                  sizeOf={() => display}
                  scale={scale}
                  titleOf={({ title }) => (several ? `${title} · ${t(display.id)}` : title)}
                  run={!several}
                />
              </Moving>
            </div>
            {several ? (
              <p
                className="content-end text-center type-caption text-muted-foreground"
                style={{ height: NAME_HEIGHT }}
              >
                {t(display.id)}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
