import type { Faces, Look } from "@app/canvas/render/scene";
import { inkOn } from "@/lib/color";
import { levelAt, OWN_INK, WORN } from "../zone-tint";
import type { Tints } from "./page-scene";

/** The faces a text is written in. */
export const FACES: Faces = {
  plain: { family: "Helvetica, Arial, sans-serif" },
  hand: { family: "Virgil", url: "/fonts/virgil/virgil.woff2" },
  code: { family: "Cascadia", url: "/fonts/cascadia/cascadia.woff2" },
};

export interface Theme {
  readonly look: Look;
  readonly tints: Tints;
  /** What an object with no colour of its own is drawn in, `0xRRGGBB`. */
  readonly ink: number;
}

/** A colour of the theme as CSS writes it. */
export function cssOf(colour: number): string {
  return `#${colour.toString(16).padStart(6, "0")}`;
}

/**
 * The board's colours under the theme `host` stands in, as the canvas takes them. Its ground is what
 * `host` stands on: the canvas paints `host` itself.
 */
export function readTheme(host: Element): Theme {
  const css = getComputedStyle(host);
  const ground = getComputedStyle(host.parentElement ?? host).backgroundColor;
  const read = colourReader();
  const cssOf = (name: string) => css.getPropertyValue(name);
  const token = (name: string) => read([cssOf(name)]);
  const levelOf = (depth: number) => cssOf(levelAt(depth));
  return {
    look: {
      background: read([ground]),
      screenTitle: token("--muted-foreground"),
      accent: token("--info"),
      guide: token("--info"),
      handle: token("--background"),
      peerName: token("--info-foreground"),
      blank: token("--muted-foreground"),
      fontFamily: css.fontFamily || "system-ui, sans-serif",
    },
    tints: {
      level: (depth) => read([levelOf(depth)]),
      title: token("--foreground"),
      titleOn: (own) => token(OWN_INK[inkOn(own)]),
      worn: (own, depth, kind) => read([levelOf(depth), own], WORN[kind]),
    },
    ink: token("--foreground"),
  };
}

/**
 * Reads CSS colours as `0xRRGGBB`, whatever they are written in (`oklch` in the theme): the first
 * painted whole, the next over it at `alpha`. Each answer is kept, a page asking for a few of them
 * hundreds of times.
 */
function colourReader(): (colours: readonly string[], alpha?: number) => number {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ink = canvas.getContext("2d", { willReadFrequently: true });
  const known = new Map<string, number>();
  return (colours, alpha = 1) => {
    if (!ink) return 0;
    const key = `${colours.join("|")}|${alpha}`;
    const kept = known.get(key);
    if (kept !== undefined) return kept;
    for (const [index, colour] of colours.entries()) {
      ink.globalAlpha = index === 0 ? 1 : alpha;
      ink.fillStyle = colour;
      ink.fillRect(0, 0, 1, 1);
    }
    const [r = 0, g = 0, b = 0] = ink.getImageData(0, 0, 1, 1).data;
    const value = (r << 16) | (g << 8) | b;
    known.set(key, value);
    return value;
  };
}
