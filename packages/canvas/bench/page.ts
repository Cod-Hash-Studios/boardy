import { BoardRenderer } from "../src/render/board-renderer";
import { zoomAt } from "../src/render/camera";
import type { Backend } from "../src/render/gpu";
import { PictureSource } from "../src/render/picture-source";
import { trialBoard, trialDrawings } from "./board";
import { dress } from "./dress";
import { trialPictures } from "./pictures";

const asked = new URLSearchParams(location.search);
const count = Number(asked.get("screens") ?? 1000);
const objects = Number(asked.get("objects") ?? 0);
const only = asked.get("gpu") as Backend | null;
const isDressed = asked.has("dressed");
const host = document.getElementById("board") as HTMLElement;
const figures = document.getElementById("figures") as HTMLElement;
const viewSize = () => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio });

const drawn: number[] = [];
let layPages: ReturnType<typeof dress> | null = null;
const { frames, screens } = trialBoard(count);
const pictures = await trialPictures(24);
const worker = new Worker("/tile.worker.js", { type: "module" });
const board = await BoardRenderer.open(host, {
  look: {
    background: 0xf4f3f1,
    screenTitle: 0x666666,
    accent: 0x2563eb,
    guide: 0xe11d48,
    handle: 0xffffff,
    peerName: 0xffffff,
    blank: 0x666666,
    fontFamily: "system-ui, sans-serif",
  },
  size: viewSize(),
  source: new PictureSource(worker),
  faces: {
    plain: { family: "Helvetica, Arial, sans-serif" },
    hand: { family: "cursive" },
    code: { family: "monospace" },
  },
  ...(only ? { order: [only] } : {}),
  onDrawn: (ms) => {
    drawn.push(ms);
    layPages?.(viewSize());
  },
});
board.putFrames(frames);
board.putScreens(
  screens.map((screen, index) => ({
    ...screen,
    version: "1",
    pictures: pictures[index % pictures.length] ?? [],
  })),
);
const drawings = trialDrawings(objects, pictures);
board.putDrawings(drawings);
if (isDressed) layPages = dress(board, screens, host);
board.setCamera({ x: -200, y: -200, zoom: 0.1 });

addEventListener("resize", () => void board.resize(viewSize()));
host.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const { camera } = board;
    if (event.ctrlKey || event.metaKey) {
      const zoom = camera.zoom * Math.exp(-event.deltaY / 100);
      board.setCamera(zoomAt(camera, { x: event.clientX, y: event.clientY }, zoom));
    } else {
      board.setCamera({
        ...camera,
        x: camera.x + event.deltaX / camera.zoom,
        y: camera.y + event.deltaY / camera.zoom,
      });
    }
  },
  { passive: false },
);
setInterval(() => {
  const { memory, pending, blurred } = board.images;
  const recent = drawn.slice(-120).sort((a, b) => a - b);
  figures.textContent = [
    `${board.backend ?? "no GPU"}, ${screens.length} screens, ${drawings.length} objects`,
    `${(recent[recent.length >> 1] ?? 0).toFixed(2)} ms a frame, ${recent.at(-1)?.toFixed(2)} at worst`,
    `${memory / 2 ** 20} MB of images, ${pending} waited for, ${blurred} not sharp`,
  ].join("\n");
}, 250);

const trial = { board, drawn, frames, screens, drawings };
export type Trial = typeof trial;
Object.assign(window, { trial });
