import { afterEach, describe, expect, it } from "bun:test";
import { CHANNEL_LIMITS, screenMessageSchema } from "@app/types/modules/screens/channel";
import { waitFor } from "@testing-library/react";
import { PlayState } from "@/modules/boards/components/play-state";
import { ScreenChannel } from "@/modules/boards/engine/screen-channel";
import { pageScript } from "../../../../api/src/modules/screens/page-script";

/**
 * What the screens of a prototype share (PRO-16), from end to end: the script of real pages, the
 * channel each is given, and the player's state between them, as `play-frame.tsx` joins them.
 */

const settled = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const leaving: (() => void)[] = [];
afterEach(() => {
  for (const leave of leaving.splice(0)) leave();
});

interface Shared {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
}

/** A page of the prototype. `busy`: what the player posts to it waits until `free()`. */
function lay(state: PlayState, { busy = false } = {}) {
  const page = new DOMParser().parseFromString(
    '<!doctype html><html><head><script data-boardy="links" data-sha="a"></script></head><body data-cb-at="0"><a href="suite.html">Suite</a></body></html>',
    "text/html",
  );
  const heard = new Map<string, (event: unknown) => void>();
  const opened: string[] = [];
  const waiting: (() => void)[] = [];
  let [ended, seen] = [false, 0];
  let leave: (() => void) | undefined;
  const channel = new ScreenChannel(
    (message) => {
      if (message.type === "state") {
        seen = message.n;
        state.change(message.changes);
      } else if (message.type === "open") opened.push(message.path);
    },
    () => {
      ended = true;
    },
  );
  const contentWindow = {
    postMessage: (data: unknown, _to: string, ports: MessagePort[]) => {
      const come = () => heard.get("message")?.({ source: parent, data, ports });
      if (busy) waiting.push(come);
      else setTimeout(come, 0);
    },
  } as unknown as Window;
  const parent = {
    postMessage: (data: { type: string }) =>
      setTimeout(() => {
        if (data.type !== "boardy:ready" || !channel.admits()) return;
        channel.open(contentWindow);
        leave?.();
        seen = 0;
        leave = state.join((values) => channel.tell({ type: "state", seen, values }));
      }, 0),
  };
  const own: { boardy?: { state: Shared } } = {};
  const globals: Record<string, unknown> = {
    document: page,
    parent,
    window: own,
    dispatchEvent: () => {},
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      heard.set(type, listener),
  };
  new Function(...Object.keys(globals), `(${pageScript})()`)(...Object.values(globals));
  leaving.push(() => {
    leave?.();
    channel.close();
  });
  return {
    state: own.boardy?.state as Shared,
    press: () => page.querySelector("a")?.click(),
    opened,
    ended: () => ended,
    free: () => {
      busy = false;
      for (const come of waiting.splice(0)) setTimeout(come, 0);
    },
  };
}

describe("what the screens of a prototype share, from one page to another", () => {
  it("PRO-16: keys taken out for as many others, or in passing, never end what a page says", async () => {
    const state = new PlayState();
    const [page, other] = [lay(state), lay(state)];
    await settled();
    const name = (of: string, n: number) => `${of}.${"product-reference".repeat(3)}.${n}`;
    for (let n = 0; n < 30; n++) page.state.set(name("old", n), n);
    await settled();
    for (let n = 0; n < 30; n++) page.state.set(name("old", n), undefined);
    for (let n = 0; n < 30; n++) page.state.set(name("new", n), { label: "x".repeat(38), n });
    await waitFor(() =>
      expect(other.state.get(name("new", 3))).toEqual({ label: "x".repeat(38), n: 3 }),
    );
    for (let n = 0; n < 30; n++) page.state.set(name("new", n), undefined);
    for (let n = 0; n < 400; n++) {
      page.state.set(`row.${n}`, n);
      page.state.set(`row.${n}`, undefined);
    }
    page.state.set("cart", 1);
    await waitFor(() => expect(other.state.get("cart")).toBe(1));
    page.press();
    await waitFor(() => expect(page.opened).toEqual(["suite.html"]));
    expect(page.ended()).toBe(false);
  });

  it("PRO-02, PRO-16: a link pressed and a value set before the player's first word came are heard", async () => {
    const page = lay(new PlayState(), { busy: true });
    page.state.set("cart", [1]);
    // Its first word answered already, the answer is still on its way as the person presses.
    await settled(20);
    page.press();
    page.free();
    await waitFor(() => expect(page.opened).toEqual(["suite.html"]));
    expect(page.state.get("cart")).toEqual([1]);
  });

  it("PRO-16: three pages written at once end alike, and one person's count loses none", async () => {
    const state = new PlayState();
    const pages = [lay(state), lay(state), lay(state)];
    await settled();
    const keys = ["a", "b", "c", "d"];
    for (let step = 0; step < 90; step++) {
      const page = pages[(step * 7) % 3];
      const key = keys[(step * 5) % 4] as string;
      page?.state.set(key, step % 5 ? step : undefined);
      if (step % 3) await settled((step * 3) % 23);
    }
    for (const [turn, page] of pages.slice(0, 2).entries()) {
      await waitFor(() => expect(page.state.get("n") ?? 0).toBe(turn * 20));
      for (let n = 0; n < 20; n++) {
        page.state.set("n", ((page.state.get("n") as number | undefined) ?? 0) + 1);
        await settled(n % 12);
      }
    }
    await waitFor(() => {
      const [first, ...others] = pages.map((page) =>
        [...keys, "n"].map((key) => page.state.get(key)),
      );
      expect(first?.at(-1)).toBe(40);
      expect(others).toEqual([first, first] as typeof others);
    });
  });

  it("PRO-16: a message that changes more keys than are held is none", () => {
    const changes = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, n) => [`k${n}`, null]));
    const taken = (value: unknown) =>
      screenMessageSchema.safeParse({ v: 1, type: "state", n: 1, changes: value }).success;
    expect(taken(changes(CHANNEL_LIMITS.stateKeys))).toBe(true);
    expect(taken(changes(CHANNEL_LIMITS.stateKeys + 1))).toBe(false);
    for (const wrong of [null, "a", { "1a": "1" }, { a: 1 }, { a: "x".repeat(4000) }])
      expect(taken(wrong)).toBe(false);
  });
});
