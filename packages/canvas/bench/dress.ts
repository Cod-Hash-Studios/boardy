import type { Bounds } from "../src/geometry/bounds";
import { Geometry } from "../src/geometry/geometry";
import type { BoardRenderer } from "../src/render/board-renderer";
import { originOf, type ViewSize } from "../src/render/camera";
import type { TrialScreen } from "./board";

/** The live pages the app keeps at once. */
const LIVE = 10;

const outlineOf = (box: Bounds) => Geometry.rectangle(box, true);

/**
 * A board at work: ten live pages under the canvas, a section's ten screens selected, a marquee,
 * guides, three others with what they hold. Returns what lays the pages, once a frame.
 */
export function dress(
  board: BoardRenderer,
  screens: readonly TrialScreen[],
  host: HTMLElement,
): (size: ViewSize) => void {
  const selected = screens.slice(0, 10);
  const [first] = selected;
  const last = selected.at(-1);
  if (!first || !last) throw new Error("The trial has too few screens to be dressed");
  const box = {
    x: first.x,
    y: first.y,
    w: last.x + last.w - first.x,
    h: last.y + last.h - first.y,
  };
  board.setInteraction({
    hovered: outlineOf(screens[12] ?? first),
    selected: selected.map(outlineOf),
    selection: { box, angle: 0, resizes: true },
    marquee: { x: box.x - 400, y: box.y + 500, w: 2600, h: 1100 },
    guides: [
      { from: { x: box.x, y: box.y - 2000 }, to: { x: box.x, y: box.y + 6000 } },
      { from: { x: box.x - 2000, y: box.y }, to: { x: box.x + 20_000, y: box.y } },
    ],
  });
  board.setPeers(
    [
      { name: "Camille", color: 0x9333ea },
      { name: "سلمى", color: 0x0f766e },
      { name: "Someone whose name is a good deal longer", color: 0xb45309 },
    ].map(({ name, color }, index) => {
      const held = screens[15 + index] ?? first;
      const cursor = { x: held.x + 900, y: held.y + 500 };
      return { id: name, name, color, cursor, selected: [outlineOf(held)] };
    }),
  );

  const pages = document.createElement("div");
  host.prepend(pages);
  const live = screens.slice(10, 10 + LIVE).map((screen) => {
    const page = document.createElement("iframe");
    page.sandbox.add("allow-scripts");
    page.srcdoc = `<body style="margin:0;background:#fde68a;font:80px system-ui"><button style="font:inherit;margin:80px">Live ${screen.id}</button>`;
    page.style.cssText = `position:absolute;left:0;top:0;border:0;transform-origin:0 0;width:${screen.w}px;height:${screen.h}px`;
    // The hole opens with the page: its image is there until then.
    page.addEventListener("load", () => {
      shown.add(screen.id);
      board.setLive(shown);
    });
    pages.append(page);
    return { screen, page };
  });
  const shown = new Set<string>();
  return (size) => {
    const { camera } = board;
    const origin = originOf(camera, size);
    for (const { screen, page } of live) {
      const x = origin.x + screen.x * camera.zoom;
      const y = origin.y + screen.y * camera.zoom;
      page.style.transform = `translate(${x}px,${y}px) scale(${camera.zoom})`;
    }
  };
}
