import type { Point } from "../geometry/bounds";
import type { Editor } from "./editor";
import type { Cursor, Press, Tool } from "./tool";

/** How long a throw takes to lose two thirds of its speed, in milliseconds. */
const FRICTION = 325;
/** In CSS pixels a millisecond: slower, a hand that lets go has not thrown, and a throw is over. */
const THROWN = 0.25;
const STOPPED = 0.02;
/** The end of the drag its speed is read on. */
const RECENT = 80;

/** Moves the board under the hand, and lets it run when thrown. */
export class HandTool implements Tool {
  readonly id = "hand";
  readonly letter = "h";
  readonly cursor: Cursor = { kind: "hand" };
  readonly #runs: () => boolean;
  #speed: Point = { x: 0, y: 0 };

  /** `runs`: whether a board thrown runs on, which a person who asked for less motion does not want. */
  constructor(runs: () => boolean = () => true) {
    this.#runs = runs;
  }

  press(start: { readonly view: Point; readonly time: number }, editor: Editor): Press {
    editor.point({ kind: "grabbing" });
    return {
      drag: () => {
        let last = start.view;
        let trail = [start];
        return {
          move: ({ view, time }) => {
            pan(editor, { x: view.x - last.x, y: view.y - last.y });
            last = view;
            trail = [...trail.filter((one) => time - one.time <= RECENT), { view, time }];
          },
          end: ({ view, time }) => {
            const from = trail.find((one) => time - one.time <= RECENT);
            const passed = from ? time - from.time : 0;
            if (!from || passed <= 0) return;
            const speed = {
              x: (view.x - from.view.x) / passed,
              y: (view.y - from.view.y) / passed,
            };
            if (Math.hypot(speed.x, speed.y) >= THROWN && this.#runs()) this.#speed = speed;
          },
        };
      },
    };
  }

  /** The board runs on for this many milliseconds; answers whether it still does. */
  glide(passed: number, editor: Editor): boolean {
    const { x, y } = this.#speed;
    if (Math.hypot(x, y) < STOPPED) return false;
    const left = Math.exp(-passed / FRICTION);
    const ran = FRICTION * (1 - left);
    if (passed > 0) pan(editor, { x: x * ran, y: y * ran });
    this.#speed = { x: x * left, y: y * left };
    return true;
  }

  stop(): void {
    this.#speed = { x: 0, y: 0 };
  }
}

function pan(editor: Editor, { x, y }: Point): void {
  const { camera } = editor;
  editor.look({ ...camera, x: camera.x - x / camera.zoom, y: camera.y - y / camera.zoom });
}
