/** A colour as an eye takes it (OKLCH): how light, how strong, and its hue in degrees. */
function read(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    light: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    strong: Math.hypot(x, y),
    hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360,
  };
}

/** Under this a colour is a grey, whatever its hue. */
const STRONG = 0.11;
/** Two hues nearer than this are one light. */
const APART = 40;

/** Not a grey, nor a black, nor a brown, which is a dark orange. */
function isVivid({ light, strong, hue }: ReturnType<typeof read>): boolean {
  const isBrown = hue > 25 && hue < 110 && light < 0.66;
  return strong >= STRONG && light > 0.38 && !isBrown;
}

/** The first colours, `most` at most, that light a page: vivid, and none like another. */
export function vividOf(colours: readonly string[], most: number): string[] {
  const kept: { colour: string; hue: number }[] = [];
  for (const colour of colours) {
    const seen = read(colour);
    if (!isVivid(seen)) continue;
    const isKnown = kept.some(({ hue }) => {
      const between = Math.abs(hue - seen.hue);
      return Math.min(between, 360 - between) < APART;
    });
    if (!isKnown) kept.push({ colour, hue: seen.hue });
    if (kept.length === most) break;
  }
  return kept.map(({ colour }) => colour);
}
