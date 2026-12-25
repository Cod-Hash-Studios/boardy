import { CanvasSource, Rectangle, Texture, TextureSource, type WebGLRenderer } from "pixi.js";
import type { Bounds } from "../geometry/bounds";
import { destroySource } from "./drawn-texture";
import { type Gpu, isWebGpu } from "./gpu";
import type { Slot } from "./sheet-packer";
import type { Sheets } from "./tile-store";
import { SHEET_SIDE } from "./tiles";

/**
 * The sheets on the GPU, written place by place. PixiJS uploads a texture whole from a copy it keeps
 * in memory: sixteen megabytes twice for each tile. Here the sheet has no copy: a tile's image goes
 * straight to its place, through the backend's own call. With no GPU, a sheet is a canvas.
 */
export class SheetTextures implements Sheets {
  readonly #gpu: Gpu;
  readonly #sheets: TextureSource[] = [];
  readonly #textures = new Map<Slot, Texture>();

  constructor(gpu: Gpu) {
    this.#gpu = gpu;
  }

  open(sheet: number): void {
    const options = {
      label: `sheet-${sheet}`,
      width: SHEET_SIDE,
      height: SHEET_SIDE,
      alphaMode: "premultiplied-alpha",
      scaleMode: "linear",
      // Collected while unused, it would come back blank: nothing holds what was written to it.
      autoGarbageCollect: false,
    } as const;
    this.#sheets[sheet] =
      this.#gpu.backend === "canvas"
        ? new CanvasSource({ ...options, resource: document.createElement("canvas") })
        : new TextureSource(options);
  }

  write(sheet: number, slot: Slot, image: ImageBitmap, drawn: Bounds): void {
    const source = this.#sheets[sheet];
    if (!source) throw new Error(`Sheet ${sheet} was never opened`);
    const { renderer } = this.#gpu;
    if (source instanceof CanvasSource) {
      source.context2D.clearRect(slot.x, slot.y, slot.w, slot.h);
      source.context2D.drawImage(image, slot.x, slot.y);
    } else if (isWebGpu(renderer)) {
      renderer.gpu.device.queue.copyExternalImageToTexture(
        { source: image },
        {
          texture: renderer.texture.getGpuSource(source),
          origin: { x: slot.x, y: slot.y },
          premultipliedAlpha: true,
        },
        { width: slot.w, height: slot.h },
      );
    } else {
      const { gl, texture } = renderer as WebGLRenderer;
      texture.bindSource(source, 0);
      // The unit it is bound to is the one written, whichever PixiJS left active.
      gl.activeTexture(gl.TEXTURE0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, slot.x, slot.y, gl.RGBA, gl.UNSIGNED_BYTE, image);
      texture.resetState();
    }
    this.#textures.set(
      slot,
      new Texture({
        source,
        frame: new Rectangle(slot.x + drawn.x, slot.y + drawn.y, drawn.w, drawn.h),
      }),
    );
  }

  textureOf(slot: Slot): Texture {
    const texture = this.#textures.get(slot);
    if (!texture) throw new Error("Nothing is written at this place");
    return texture;
  }

  release(slot: Slot): void {
    this.#textures.get(slot)?.destroy();
    this.#textures.delete(slot);
  }

  destroy(): void {
    for (const texture of this.#textures.values()) texture.destroy();
    this.#textures.clear();
    for (const sheet of this.#sheets) destroySource(sheet);
  }
}
