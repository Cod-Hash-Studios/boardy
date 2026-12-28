import { flushSync } from "react-dom";

/** How a thing goes from here to there: `move` on the spring of `globals.css`, `fade` on its entrance. */
const KINDS = {
  move: ["--duration-spring", "--ease-spring"],
  fade: ["--duration-base", "--ease-out"],
} as const;

const milliseconds = (value: string) =>
  Number.parseFloat(value) * (value.trim().endsWith("ms") ? 1 : 1000) || 0;

/**
 * Plays frames of `transform`, `translate` or `opacity` on an element, by the stylesheet's own
 * durations and curves. Answers nothing, and the element is at its end at once, for who asked for
 * less motion.
 */
export function glide(
  element: Element,
  frames: Keyframe[],
  kind: keyof typeof KINDS,
): Animation | null {
  if (typeof element.animate !== "function") return null;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const styles = getComputedStyle(document.documentElement);
  const [duration, easing] = KINDS[kind].map((name) => styles.getPropertyValue(name).trim());
  return element.animate(frames, {
    duration: milliseconds(duration ?? ""),
    easing: easing || "ease",
  });
}

/**
 * A picture flies from where it is to a smaller place, which it fills as it lands. The page is changed
 * first, at once, since the place comes with the change; with none, nothing flies.
 */
export function fly(
  picture: HTMLImageElement | null,
  change: () => void,
  placeOf: () => Element | null | undefined,
): void {
  flushSync(change);
  const place = placeOf();
  if (picture && place) flyTo(picture, place);
}

function flyTo(picture: HTMLImageElement, place: Element): void {
  const [from, to] = [picture.getBoundingClientRect(), place.getBoundingClientRect()];
  const drawn = getComputedStyle(place);
  const flying = document.createElement("div");
  flying.className = "flying";
  flying.setAttribute("aria-hidden", "true");
  Object.assign(flying.style, {
    left: `${to.left}px`,
    top: `${to.top}px`,
    width: `${to.width}px`,
    height: `${to.height}px`,
    borderRadius: drawn.borderRadius,
    backgroundImage: `url(${JSON.stringify(picture.currentSrc || picture.src)})`,
  });
  document.body.append(flying);
  const start = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  const flight = glide(flying, [{ transform: start }, { transform: "none" }], "move");
  if (!flight) {
    flying.remove();
    return;
  }
  // Seen once, on its way: its place stays empty until it lands.
  const waiting = place.animate([{ opacity: 0 }, { opacity: 0 }], {
    duration: Number(flight.effect?.getTiming().duration) || 0,
  });
  void flight.finished
    .catch(() => undefined)
    .then(() => {
      flying.remove();
      waiting.cancel();
    });
}
