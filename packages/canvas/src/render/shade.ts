import { type Container, Mesh, MeshGeometry, Rectangle, Texture } from "pixi.js";
import { drawnTexture } from "./drawn-texture";
import type { Backend } from "./gpu";
import type { Triangles } from "./ribbon";
import { pathOf } from "./triangle-path";

/** Texels across: from none to whole over the first two, whole to the last. */
const SIDE = 4;

/**
 * The one small picture lines, insides and plain boxes are drawn from, tinted: how opaque a point of
 * them is, is where it reads the picture. One texture, so that all are drawn at once with the tiles.
 */
export class Shade {
  readonly ramp = drawnTexture({ w: SIDE, h: SIDE, density: 1 }, (ink) =>
    ink.fillRect(1, 0, SIDE - 1, SIDE),
  );
  readonly plain = new Texture({ source: this.ramp.source, frame: new Rectangle(2, 1, 1, 1) });
  readonly #backend: Backend;

  constructor(backend: Backend) {
    this.#backend = backend;
  }

  /** Triangles in one colour, `0xRRGGBB`: its `tint`, changed as any other. */
  fill(triangles: Triangles, tint: number): Container {
    if (this.#backend === "canvas") return pathOf(triangles, tint);
    return meshOf(triangles, this.ramp, tint);
  }
}

function meshOf({ points, alphas, corners }: Triangles, ramp: Texture, tint: number): Mesh {
  const uvs = new Float32Array(points.length);
  for (const [at, alpha] of alphas.entries()) {
    uvs[2 * at] = (0.5 + alpha) / SIDE;
    uvs[2 * at + 1] = 0.5;
  }
  const geometry = new MeshGeometry({
    positions: new Float32Array(points),
    uvs,
    indices: new Uint32Array(corners),
  });
  // With the tiles and all the other drawings, in one draw, however many points it has.
  geometry.batchMode = "batch";
  return new Mesh({ geometry, texture: ramp, tint });
}
