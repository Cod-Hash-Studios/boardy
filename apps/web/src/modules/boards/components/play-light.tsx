import type { PlayScreenDTO } from "@app/types/modules/boards/dto";

/** The light a screen throws on what holds it: its own picture, out of focus. */
export function PlayLight({ screen }: { screen: Pick<PlayScreenDTO, "imageUrl"> }) {
  if (!screen.imageUrl) return null;
  return (
    // biome-ignore lint/performance/noImgElement: a short-lived signed address of `screens`, which an optimiser would cache past its life.
    <img
      src={screen.imageUrl}
      alt=""
      className="pointer-events-none absolute inset-0 -z-10 size-full md:scale-150 object-cover opacity-40 blur-3xl dark:opacity-20"
    />
  );
}
