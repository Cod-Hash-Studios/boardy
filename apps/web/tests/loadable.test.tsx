import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { act, render, screen } from "@testing-library/react";
import { loadable, loadWhenIdle } from "@/lib/loadable";

/**
 * A control of the board loaded on first use (the rename, the undo's buttons, the exports, the
 * warning's tip): a cut that fails its load never takes the board down. The control is absent, or
 * its stand-in shows, and it comes once the network is back.
 */
function Control({ label }: { label: string }) {
  return <button type="button">{label}</button>;
}

function failingOnce() {
  let calls = 0;
  const load = () => {
    calls++;
    return calls === 1
      ? Promise.reject(new Error("ChunkLoadError: Failed to load chunk"))
      : Promise.resolve(Control);
  };
  return { load, calls: () => calls };
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
/** The browser offline, as a cut says it: its failed loads are the network's, not faults. */
const goOffline = () =>
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
const goOnline = () => delete (navigator as { onLine?: boolean }).onLine;
let quiet: ReturnType<typeof spyOn> | null = null;
beforeEach(() => {
  quiet = spyOn(globalThis, "reportError").mockImplementation(() => {});
});
afterEach(async () => {
  goOnline();
  // A part still absent tries again at the network's return: here, never in the next file.
  window.dispatchEvent(new Event("online"));
  await settle();
  quiet?.mockRestore();
});

it("a failed load leaves the board standing, the control absent, and it comes once back online", async () => {
  goOffline();
  const { load, calls } = failingOnce();
  const Rename = loadable(load);
  render(
    <main>
      <p>Le tableau</p>
      <Rename label="Renommer l'écran" />
    </main>,
  );
  await settle();
  expect(screen.getByText("Le tableau")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Renommer l'écran" })).toBeNull();
  expect(calls()).toBe(1);
  goOnline();
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(await screen.findByRole("button", { name: "Renommer l'écran" })).not.toBeNull();
  expect(calls()).toBe(2);
});

it("its stand-in shows while it cannot load", async () => {
  goOffline();
  const Tip = loadable<{ label: string }>(
    () => Promise.reject(new Error("offline")),
    () => <span>Triangle</span>,
  );
  render(<Tip label="x" />);
  await settle();
  expect(screen.getByText("Triangle")).not.toBeNull();
});

it("a control mounted again after a failure tries again, without waiting for the network's event", async () => {
  goOffline();
  const { load, calls } = failingOnce();
  const Rename = loadable(load);
  const first = render(<Rename label="Renommer" />);
  await settle();
  first.unmount();
  render(<Rename label="Renommer" />);
  expect(await screen.findByRole("button", { name: "Renommer" })).not.toBeNull();
  expect(calls()).toBe(2);
});

it("online, a failed load is reported, never hidden, and the part stays absent", async () => {
  const report = quiet as ReturnType<typeof spyOn>;
  const failure = new Error("Failed to load chunk after a deploy");
  const Canvas = loadable<{ label: string }>(() => Promise.reject(failure));
  render(<Canvas label="Toile" />);
  await settle();
  expect(report).toHaveBeenCalledWith(failure);
  expect(screen.queryByRole("button", { name: "Toile" })).toBeNull();
  expect(Canvas.loaded()).toBe(false);
});

it("offline, a failed load is no fault to report: the network's", async () => {
  const report = quiet as ReturnType<typeof spyOn>;
  goOffline();
  const Part = loadable<{ label: string }>(() => Promise.reject(new Error("offline")));
  render(<Part label="x" />);
  await settle();
  expect(report).not.toHaveBeenCalled();
});

it("loaded while the browser is idle, one part after the other, each shows at its first press", async () => {
  const asked: string[] = [];
  const part = (name: string) =>
    loadable<{ label: string }>(() => {
      asked.push(name);
      return Promise.resolve(Control);
    });
  const [Menu, Layers, Share] = [part("menu"), part("layers"), part("share")] as const;
  const idle: (() => void)[] = [];
  const held = { idle: window.requestIdleCallback, cancel: window.cancelIdleCallback };
  Object.assign(window, {
    requestIdleCallback: (go: () => void) => idle.push(go),
    cancelIdleCallback: (at: number) => {
      idle[at - 1] = () => {};
    },
  });
  try {
    const stop = loadWhenIdle([Menu, Layers, Share]);
    expect(asked).toEqual([]);
    idle[0]?.();
    idle[1]?.();
    expect(asked).toEqual(["menu", "layers"]);
    stop();
    idle[2]?.();
    expect(asked).toEqual(["menu", "layers"]);
    await settle();
    render(<Layers label="Calques" />);
    expect(screen.getByRole("button", { name: "Calques" })).not.toBeNull();
    expect(asked).toEqual(["menu", "layers"]);
  } finally {
    Object.assign(window, { requestIdleCallback: held.idle, cancelIdleCallback: held.cancel });
  }
});
