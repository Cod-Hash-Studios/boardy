/**
 * The one reading of `globals.css` colour tokens, as a browser paints them.
 * The contrast test and the native theme both use it, so a value is never
 * converted two ways.
 */

import {
  blend,
  clampRgb,
  converter,
  formatHex,
  formatHex8,
  type Oklch,
  parse,
  type Rgb,
  wcagContrast,
  wcagLuminance,
} from "culori";
import postcss, { type Root } from "postcss";

export type { Rgb };

const toRgb = converter("rgb");

/** Throws on anything else rather than read it as black. */
function oklchOf(value: string): Oklch {
  const colour = parse(value.trim());
  if (colour?.mode !== "oklch") throw new Error(`${value} is no oklch() colour`);
  return colour;
}

export function alphaOf(value: string): number {
  return oklchOf(value).alpha ?? 1;
}

export function painted(colour: string | Rgb): Rgb {
  return typeof colour === "string" ? clampRgb(toRgb(oklchOf(colour))) : colour;
}

/** Clipped to the sRGB gamut, with alpha as a fourth byte. */
export function hexOf(value: string): string {
  const rgb = painted(value);
  return value.includes("/") ? formatHex8(rgb) : formatHex(rgb);
}

export const luminance = (colour: string | Rgb): number =>
  wcagLuminance({ ...painted(colour), alpha: 1 });

export const ratio = (a: string | Rgb, b: string | Rgb): number =>
  wcagContrast({ ...painted(a), alpha: 1 }, { ...painted(b), alpha: 1 });

/** Blends in gamma-encoded sRGB, as a browser composites a translucent token. */
export function composite(colour: string, surface: string | Rgb, share = alphaOf(colour)): Rgb {
  return blend(
    [
      { ...painted(surface), alpha: 1 },
      { ...painted(colour), alpha: share },
    ],
    "normal",
  );
}

export const luminanceOver = (colour: string, surface: string | Rgb, share = alphaOf(colour)) =>
  luminance(composite(colour, surface, share));

export const ratioOver = (text: string, colour: string, surface: string, share = alphaOf(colour)) =>
  ratio(text, composite(colour, surface, share));

export const stylesheet = (css: string): Root => postcss.parse(css);

/** Names are given without their `--`. */
export function blocks(css: string | Root, selector: string): Map<string, string>[] {
  const root = typeof css === "string" ? stylesheet(css) : css;
  const found: Map<string, string>[] = [];
  for (const node of root.nodes) {
    // A rule opened by several selectors is each one's block: `.light, :root` is `:root`'s.
    const opened =
      node.type === "rule"
        ? node.selectors.includes(selector)
          ? selector
          : node.selector
        : node.type === "atrule"
          ? `@${node.name}${node.params ? ` ${node.params}` : ""}`
          : null;
    if (opened !== selector || !("each" in node)) continue;
    const declared = new Map<string, string>();
    node.each((child) => {
      if (child.type === "decl" && child.prop.startsWith("--"))
        declared.set(child.prop.slice(2), child.value);
    });
    found.push(declared);
  }
  return found;
}

/** Throws when the block declares no token. */
export function themeTokens(css: string | Root, selector: string): Map<string, string> {
  const [block] = blocks(css, selector);
  if (!block) throw new Error(`no ${selector} block in globals.css`);
  const found = new Map([...block].filter(([, value]) => value.startsWith("oklch(")));
  if (found.size === 0) throw new Error(`no oklch tokens in ${selector}`);
  return found;
}

/** One theme block of `globals.css`: a preset in a scheme, and the selector that opens it. */
export interface ThemeBlock {
  /** `light` and `dark` for the base preset, whose blocks are `:root` and `.dark`; `<preset> <scheme>` for another. */
  name: string;
  preset: string;
  scheme: "light" | "dark";
  selector: string;
}

/** The base preset's id: its blocks are `:root` and `.dark`, which every other reader takes. */
export const BASE_PRESET = "boardy";

/**
 * Every theme block of `globals.css`: `:root` and `.dark`, the base
 * preset, then each other preset's `:root[data-preset="<id>"]` and
 * `:root[data-preset="<id>"].dark`.
 */
export function themeBlocks(css: string | Root): ThemeBlock[] {
  const root = typeof css === "string" ? stylesheet(css) : css;
  const found: ThemeBlock[] = [];
  for (const node of root.nodes) {
    if (node.type !== "rule") continue;
    const hit = node.selectors
      .map((one) => /^(?::root|\.dark|:root\[data-preset="([\w-]+)"\](\.dark)?)$/.exec(one))
      .find((one) => one !== null);
    if (!hit) continue;
    const [selector, preset, dark] = hit;
    const scheme = selector === ".dark" || dark ? "dark" : "light";
    found.push(
      preset
        ? { name: `${preset} ${scheme}`, preset, scheme, selector }
        : { name: scheme, preset: BASE_PRESET, scheme, selector },
    );
  }
  return found;
}
