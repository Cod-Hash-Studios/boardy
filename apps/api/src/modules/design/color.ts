/** A colour as a browser shows it, on 8 bits a channel, and its place in a perceptual space. */
export interface Color {
  /** `#10241b`, its opacity apart: a shade at half its strength is still that shade. */
  hex: string;
  /** 0 to 1. */
  alpha: number;
}

const byte = (value: number) => Math.min(255, Math.max(0, Math.round(value)));
const hexOf = (rgb: readonly number[]) =>
  `#${rgb.map((value) => byte(value).toString(16).padStart(2, "0")).join("")}`;

/** Read by hand, which `Bun.color` answers nothing for. */
const OK =
  /^okl(ab|ch)\(\s*([\d.]+)(%?)\s+(-?[\d.]+)\s+(-?[\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+)(%?)\s*)?\)$/i;

/** A colour written as CSS writes it; `null` for what names none alone (`inherit`, one made of a variable). */
export function colorOf(written: string): Color | null {
  const ok = OK.exec(written);
  if (ok) {
    const lightness = Number(ok[2]) / (ok[3] ? 100 : 1);
    const [first, second] = [Number(ok[4]), Number(ok[5])];
    const hue = (second * Math.PI) / 180;
    const polar = ok[1]?.toLowerCase() === "ch";
    const lab: Lab = polar
      ? [lightness, first * Math.cos(hue), first * Math.sin(hue)]
      : [lightness, first, second];
    const alpha = ok[6] === undefined ? 1 : Number(ok[6]) / (ok[7] ? 100 : 1);
    return { hex: hexOf(rgbOf(lab)), alpha: Math.min(1, alpha) };
  }
  const read = Bun.color(written, "[rgba]");
  if (!Array.isArray(read)) return null;
  const [r, g, b, a] = read;
  return { hex: hexOf([r, g, b]), alpha: a / 255 };
}

export type Lab = readonly [number, number, number];

/** OKLab (Björn Ottosson, 2020): equal distances look equally far. */
export function labOf(hex: string): Lab {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value > 0.04045 ? ((value + 0.055) / 1.055) ** 2.4 : value / 12.92;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function rgbOf([lightness, a, b]: Lab): number[] {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((value) => 255 * (value > 0.0031308 ? 1.055 * value ** (1 / 2.4) - 0.055 : 12.92 * value));
}

/** How far apart two colours look: 0 for the same, 1 from black to white. */
export function distance(one: Lab, other: Lab): number {
  return Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]);
}

/** The hues of OKLab by where each ends, in degrees. */
const HUES: readonly (readonly [number, string])[] = [
  [15, "pink"],
  [40, "red"],
  [75, "orange"],
  [115, "yellow"],
  [165, "green"],
  [215, "teal"],
  [275, "blue"],
  [325, "purple"],
  [360, "pink"],
];

/** What a colour is called for want of a better name: `green-700`, `gray-100`, `white`. */
export function nameOf(hex: string): string {
  const [lightness, a, b] = labOf(hex);
  if (hex === "#ffffff") return "white";
  if (hex === "#000000") return "black";
  const step = Math.min(950, Math.max(50, Math.round((1 - lightness) * 20) * 50));
  if (Math.hypot(a, b) < 0.012) return `gray-${step}`;
  const degrees = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return `${HUES.find(([end]) => degrees < end)?.[1] ?? "pink"}-${step}`;
}
