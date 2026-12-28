import type { Area } from "@/components/references/picture";

/** How close a picture comes to one of its parts: past this, it is only blur. */
const CLOSEST = 2.6;
/** What is left around the part. */
const AIR = 0.86;

/** The `transform` that frames a part of a picture in the picture's own box, never past its edges. */
export function framed(area: Area | null): string {
  if (!area) return "none";
  const scale = Math.max(1, Math.min(CLOSEST, AIR * Math.min(100 / area.w, 100 / area.h)));
  const shift = (from: number, size: number) =>
    Math.min(0, Math.max(100 - 100 * scale, 50 - scale * (from + size / 2)));
  const [x, y] = [shift(area.x, area.w), shift(area.y, area.h)];
  return `translate(${x.toFixed(2)}%, ${y.toFixed(2)}%) scale(${scale.toFixed(3)})`;
}
