import { beforeEach, expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import { DragToDismiss } from "@/components/drag-to-dismiss";
import { renderWithProviders } from "../helpers/render";

/**
 * A detail a finger drags away (`components/drag-to-dismiss.tsx`): the
 * thresholds, the velocity and a cancelled drag, on a view 400 px wide.
 * Its spec on a phone went with the example module, whose detail it moved; the board's
 * screens bring the next one.
 */
const WIDTH = 400;

beforeEach(() => {
  // The tokens `globals.css` declares, which happy-dom does not load.
  const root = document.documentElement.style;
  for (const [name, value] of Object.entries({
    "--spring-damping": "1",
    "--spring-response": "0.4",
    "--spring-flick-damping": "0.85",
    "--spring-flick-response": "0.35",
    "--dismiss-distance": "0.35",
    "--dismiss-velocity": "500",
    "--duration-base": "240ms",
  }))
    root.setProperty(name, value);
  // Something of the app behind the detail, as after a tap in the list.
  window.history.pushState({}, "", "/fr/elements/1");
});

function view() {
  const rendered = renderWithProviders(
    <DragToDismiss fallback="/dashboard">
      <p>Detail</p>
    </DragToDismiss>,
  );
  const element = screen.getByText("Detail").parentElement as HTMLElement;
  Object.defineProperty(element, "offsetWidth", { value: WIDTH });
  return { ...rendered, element };
}

/** A pointer event at `x` px and `t` ms, `timeStamp` included, which an init cannot set. */
function pointer(
  element: HTMLElement,
  type: string,
  { x, y = 300, t, kind = "touch" }: { x: number; y?: number; t: number; kind?: string },
) {
  const event = new PointerEvent(type, {
    bubbles: true,
    pointerId: 1,
    pointerType: kind,
    isPrimary: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "timeStamp", { value: t });
  element.dispatchEvent(event);
}

function drag(element: HTMLElement, from: number, to: number, ms: number) {
  pointer(element, "pointerdown", { x: from, t: 0 });
  const steps = 10;
  for (let step = 1; step <= steps; step++)
    pointer(element, "pointermove", {
      x: from + ((to - from) * step) / steps,
      t: (ms * step) / steps,
    });
}

it("goes Back once released past the distance, even slowly", async () => {
  const { element, router } = view();
  drag(element, 60, 260, 2000);
  expect(element.style.transform).toBe("translateX(200px)");
  pointer(element, "pointerup", { x: 260, t: 2000 });
  await waitFor(() => expect(router).toEqual([{ method: "back" }]));
});

it("goes Back when thrown short of the distance", async () => {
  const { element, router } = view();
  drag(element, 60, 120, 60);
  pointer(element, "pointerup", { x: 120, t: 60 });
  await waitFor(() => expect(router).toEqual([{ method: "back" }]));
});

it("springs home when let go short and slow, going nowhere", async () => {
  const { element, router } = view();
  drag(element, 60, 120, 1000);
  pointer(element, "pointerup", { x: 120, t: 1000 });
  await waitFor(() => expect(element.style.transform).toBe(""));
  expect(router).toEqual([]);
});

it("springs home when the browser takes the gesture over, past the distance or not", async () => {
  const { element, router } = view();
  drag(element, 60, 300, 100);
  pointer(element, "pointercancel", { x: 300, t: 100 });
  await waitFor(() => expect(element.style.transform).toBe(""));
  expect(router).toEqual([]);
});

it("leaves a vertical move to the page's scroll, a mouse to its Back, the left edge to Safari's", () => {
  const { element } = view();
  pointer(element, "pointerdown", { x: 100, y: 300, t: 0 });
  pointer(element, "pointermove", { x: 104, y: 340, t: 50 });
  pointer(element, "pointermove", { x: 200, y: 345, t: 100 });
  expect(element.style.transform).toBe("");
  pointer(element, "pointerup", { x: 200, t: 100 });

  pointer(element, "pointerdown", { x: 100, t: 200, kind: "mouse" });
  pointer(element, "pointermove", { x: 250, t: 300, kind: "mouse" });
  expect(element.style.transform).toBe("");
  pointer(element, "pointerup", { x: 250, t: 300, kind: "mouse" });

  pointer(element, "pointerdown", { x: 8, t: 400 });
  pointer(element, "pointermove", { x: 200, t: 500 });
  expect(element.style.transform).toBe("");
});
