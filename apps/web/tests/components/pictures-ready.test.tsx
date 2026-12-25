import { afterEach, beforeEach, expect, it } from "bun:test";
import { act, render, waitFor } from "@testing-library/react";
import { usePicturesReady } from "@/hooks/use-pictures-ready";

/** Each picture asked for, by its address, with the hand that finishes its decoding. */
let decoding: Map<string, () => void>;
const realImage = globalThis.Image;

beforeEach(() => {
  decoding = new Map();
  globalThis.Image = class {
    src = "";
    decode(): Promise<void> {
      return new Promise((resolve) => decoding.set(this.src, resolve));
    }
  } as unknown as typeof Image;
});

afterEach(() => {
  globalThis.Image = realImage;
});

function Grid({ sources, wait }: { sources: string[]; wait: number }) {
  return <p>{usePicturesReady(sources, wait) ? "grid" : "skeleton"}</p>;
}

it("shows the grid once its pictures are decoded, and keeps it when the addresses change", async () => {
  const { container, rerender } = render(<Grid sources={["/a.png", "/b.png"]} wait={60_000} />);
  expect(container.textContent).toBe("skeleton");
  await act(async () => decoding.get("/a.png")?.());
  expect(container.textContent).toBe("skeleton");
  await act(async () => decoding.get("/b.png")?.());
  expect(container.textContent).toBe("grid");
  // A later read signs the pictures again: the grid never goes back to its skeleton.
  rerender(<Grid sources={["/a.png?v=2"]} wait={60_000} />);
  expect(container.textContent).toBe("grid");
});

it("shows the grid without its pictures once the wait is over, and at once with none", async () => {
  const slow = render(<Grid sources={["/slow.png"]} wait={20} />);
  expect(slow.container.textContent).toBe("skeleton");
  await waitFor(() => expect(slow.container.textContent).toBe("grid"));
  const none = render(<Grid sources={[]} wait={60_000} />);
  expect(none.container.textContent).toBe("grid");
});
