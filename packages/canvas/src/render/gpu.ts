// The app's CSP refuses `eval`, which PixiJS writes its uniforms with unless this is loaded first.
import "pixi.js/unsafe-eval";
import { autoDetectRenderer, type Renderer, RendererType, type WebGPURenderer } from "pixi.js";
import type { ViewSize } from "./camera";

/** What draws: a GPU, by one of two doors, or the browser's own 2D canvas where it has none. */
export type Backend = "webgpu" | "webgl" | "canvas";

/** In the order they are tried (decision 0037). */
export const BACKENDS: readonly Backend[] = ["webgpu", "webgl", "canvas"];

export interface Gpu {
  readonly backend: Backend;
  readonly renderer: Renderer;
  readonly canvas: HTMLCanvasElement;
  close(): void;
}

/**
 * Opens the first backend of `order` that starts, each on a canvas of its own: a canvas that once
 * gave a WebGPU context never gives a WebGL one. `onLost` is called once, when the browser takes the
 * GPU back; what was opened draws nothing from then on, and is closed by the caller.
 */
export async function openGpu(
  order: readonly Backend[],
  size: ViewSize,
  onLost: () => void,
): Promise<Gpu> {
  const refusals: unknown[] = [];
  for (const backend of order) {
    const canvas = document.createElement("canvas");
    // Over the pages the caller lays before it, which take the pointer themselves.
    canvas.style.cssText = "position:absolute;left:0;top:0;pointer-events:none";
    try {
      const renderer = await autoDetectRenderer({
        // An array, never a string: a string falls back by itself, on this same canvas.
        preference: [backend],
        canvas,
        width: size.width,
        height: size.height,
        resolution: size.dpr,
        autoDensity: true,
        // Clear wherever nothing is drawn: the live pages lie under it (decision 0034).
        backgroundAlpha: 0,
        antialias: false,
        // Neither PixiJS's events nor its accessibility layer: the board has its own.
        skipExtensionImports: true,
      });
      return { backend, renderer, canvas, close: watchLoss(renderer, canvas, onLost) };
    } catch (error) {
      refusals.push(error);
    }
  }
  throw new AggregateError(refusals, "No backend could be started");
}

function watchLoss(renderer: Renderer, canvas: HTMLCanvasElement, onLost: () => void): () => void {
  let open = true;
  const lost = () => {
    if (open) onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  if (isWebGpu(renderer)) void renderer.gpu.device.lost.then(lost);
  return () => {
    open = false;
    canvas.removeEventListener("webglcontextlost", lost);
    renderer.destroy({ removeView: true });
  };
}

export function isWebGpu(renderer: Renderer): renderer is WebGPURenderer {
  return renderer.type === RendererType.WEBGPU;
}
