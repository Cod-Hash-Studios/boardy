import { afterEach, beforeEach, expect, test } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditingCanvas } from "@/modules/boards/canvas/editing-canvas";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import { emptySnapshot } from "@/modules/boards/engine/page-store";
import { messageOf, renderWithProviders } from "../../../helpers/render";

const t = messageOf();
const { Worker } = globalThis;
/** The workers still running: each opening of the board starts one, which leaves with it. */
const running = new Set<object>();
let started = 0;

beforeEach(() => {
  started = 0;
  running.clear();
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    writable: true,
    value: class extends EventTarget {
      constructor() {
        super();
        started++;
        running.add(this);
      }
      postMessage() {}
      terminate() {
        running.delete(this);
      }
    },
  });
});
afterEach(() => {
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    writable: true,
    value: Worker,
  });
});

test("a board that cannot open says so in its place, and opens again when asked", async () => {
  // This document draws on no canvas, as a browser with no context left to give.
  const store = new MemoryPageStore(emptySnapshot("page"));
  renderWithProviders(<EditingCanvas store={store} tool="select" />);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain(t("boards.board.loadError"));
  await waitFor(() => expect(running.size).toBe(0));
  const before = started;
  await userEvent.click(screen.getByRole("button", { name: t("common.retry") }));
  expect(started).toBe(before + 1);
  await screen.findByRole("alert");
});
