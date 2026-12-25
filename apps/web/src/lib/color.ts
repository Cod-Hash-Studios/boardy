/** A colour as the app stores one: `#rrggbb`, lower case. */
export const HEX_COLOR = /^#[0-9a-f]{6}$/;

/** What a person typed as a colour, as the app stores it; `null` when it is none. */
export function hexOf(typed: string): string | null {
  const text = typed.trim().toLowerCase();
  const digits = text.startsWith("#") ? text.slice(1) : text;
  if (/^[0-9a-f]{3}$/.test(digits)) return `#${[...digits].map((digit) => digit + digit).join("")}`;
  return /^[0-9a-f]{6}$/.test(digits) ? `#${digits}` : null;
}

/** A channel of sRGB, 0 to 255, in linear light (WCAG 2.2, relative luminance). */
function linear(channel: number): number {
  const share = channel / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
}

/** A colour's relative luminance, 0 to 1 (WCAG 2.2). */
function luminanceOf(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * linear((value >> 16) & 255) +
    0.7152 * linear((value >> 8) & 255) +
    0.0722 * linear(value & 255)
  );
}

/**
 * Whether what is drawn on a colour is light or dark: light until the colour is pale (a relative
 * luminance past 0.5, an amber, a lime), where a white mark would be lost. The design system's own
 * orange keeps its white mark, as its project logos are drawn.
 */
export function inkOn(hex: string): "light" | "dark" {
  return luminanceOf(hex) > 0.5 ? "dark" : "light";
}

/**
 * Whether words to read on a colour are light or dark: the one of white and black that contrasts
 * most with it, 4.5:1 at least on any colour. A mark (`inkOn`) is larger, and keeps the brand's look.
 */
export function textInkOn(hex: string): "light" | "dark" {
  return luminanceOf(hex) > 0.179 ? "dark" : "light";
}
