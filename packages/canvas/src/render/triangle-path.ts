import { type CanvasRenderer, type Container, RenderContainer } from "pixi.js";
import type { Point } from "../geometry/bounds";
import type { Triangles } from "./ribbon";

/**
 * Triangles as they are drawn with no GPU, whose renderer knows no mesh: one path, its edges smoothed
 * by the browser.
 */
export function pathOf(triangles: Triangles, tint: number): Container {
  const path = new Path2D();
  for (const [first, ...others] of edgesOf(triangles)) {
    if (!first) continue;
    path.moveTo(first.x, first.y);
    for (const { x, y } of others) path.lineTo(x, y);
    path.closePath();
  }
  const opacity = triangles.alphas.reduce((most, alpha) => Math.max(most, alpha), 0);
  const view: RenderContainer = new RenderContainer({
    tint,
    render: (renderer) => {
      const { canvasContext } = renderer as CanvasRenderer;
      canvasContext.setContextTransform(view.groupTransform);
      canvasContext.setBlendMode("normal");
      const ink = canvasContext.activeContext;
      ink.globalAlpha = opacity;
      ink.fillStyle = `#${view.tint.toString(16).padStart(6, "0")}`;
      ink.fill(path);
    },
  });
  return view;
}

/**
 * What of each triangle is at least half as opaque as it gets: the fading edges of a line meet there
 * at the line's true width, and one thinner than a pixel covers what it should. All go round the
 * same way, so that a path leaves no seam where two of them meet.
 */
export function edgesOf({ points, alphas, corners }: Triangles): Point[][] {
  const edges: Point[][] = [];
  for (let at = 0; at < corners.length; at += 3) {
    const spots = corners.slice(at, at + 3).map((corner) => ({
      x: points[2 * corner] ?? 0,
      y: points[2 * corner + 1] ?? 0,
      alpha: alphas[corner] ?? 0,
    }));
    const half = Math.max(...spots.map(({ alpha }) => alpha)) / 2;
    const kept = spots.flatMap((spot, index) => {
      const next = spots[(index + 1) % 3] ?? spot;
      const own = spot.alpha >= half ? [spot] : [];
      if (spot.alpha >= half === next.alpha >= half) return own;
      const part = (half - spot.alpha) / (next.alpha - spot.alpha);
      const crossed = {
        x: spot.x + (next.x - spot.x) * part,
        y: spot.y + (next.y - spot.y) * part,
      };
      return [...own, crossed];
    });
    const turn = kept.reduce((sum, { x, y }, index) => {
      const next = kept[(index + 1) % kept.length] ?? { x, y };
      return sum + x * next.y - next.x * y;
    }, 0);
    if (turn === 0) continue;
    edges.push((turn > 0 ? kept : kept.reverse()).map(({ x, y }) => ({ x, y })));
  }
  return edges;
}
