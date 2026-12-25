import { CanvasSource, Texture, type TextureSource } from "pixi.js";

/** A small picture drawn once, `density` texels to a unit of its size, and tinted where it is used. */
export function drawnTexture(
  { w, h, density, scaled = false }: { w: number; h: number; density: number; scaled?: boolean },
  draw: (ink: CanvasRenderingContext2D) => void,
): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * density);
  canvas.height = Math.round(h * density);
  const ink = canvas.getContext("2d");
  if (!ink) throw new Error("The browser gave no 2D canvas to draw a part of the board on");
  ink.scale(density, density);
  ink.fillStyle = "#fff";
  ink.strokeStyle = "#fff";
  draw(ink);
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      resolution: density,
      autoGenerateMipmaps: scaled,
      scaleMode: "linear",
    }),
  });
}

export function destroyDrawn(texture: Texture): void {
  destroySource(texture.source);
  texture.destroy();
}

/** Once nothing draws from it again. */
export function destroySource(source: TextureSource): void {
  unheard(source);
  source.destroy();
}

/**
 * PixiJS keeps for good, outside any renderer, the groups of textures it once drew together, and
 * they warn of each one destroyed.
 */
export function unheard(source: TextureSource): void {
  source.removeAllListeners("change");
  source.style.removeAllListeners("change");
}
