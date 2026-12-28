import { describe, expect, it } from "bun:test";
import {
  CHANNEL_LIMITS,
  ELEMENT_SPACES,
  SCREEN_SIDES,
  SCREEN_TRANSITIONS,
  type ScreenMessage,
  screenMessageSchema,
  TOOL_LETTERS,
} from "@app/types/modules/screens/channel";
import fc from "fast-check";
import { ScreenChannel } from "@/modules/boards/engine/screen-channel";
import { portsRead } from "../../../helpers/page-port";

/** The channel of a screen's page (decision 0032): the page is untrusted code. */

const SHA = "a".repeat(64);
const where = { x: 1, y: 2, shift: false, ctrl: false, meta: false, alt: false };

/** A page that says it is ready: the port it was given, and what the board heard of it. */
async function page() {
  const heard: ScreenMessage[] = [];
  let floods = 0;
  const channel = new ScreenChannel(
    (message) => heard.push(message),
    () => floods++,
  );
  const ports: MessagePort[] = [];
  const greeted: unknown[] = [];
  const window = {
    postMessage: (data: unknown, _origin: string, [port]: MessagePort[]) => {
      greeted.push(data);
      ports.push(port as MessagePort);
    },
  } as unknown as Window;
  channel.open(window);
  return { channel, window, ports, greeted, heard, floods: () => floods };
}

const length = fc.double({ min: -1e6, max: 1e6, noNaN: true });
const side = fc.double({ min: 0, max: 1e6, noNaN: true });
const frame = fc.record({ x: length, y: length, w: side, h: side });

const outline = {
  v: 1,
  type: "outlined",
  sha256: SHA,
  at: { hover: null, selected: [] },
  hover: null,
  selected: null,
};

/** A state's name (PRO-23). */
const stateName = fc.constantFrom("empty", "no-result", "a1");
const message = fc.oneof(
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constant("outlined"),
    sha256: fc.option(fc.constant(SHA)),
    at: fc.record({ hover: fc.option(fc.nat()), selected: fc.array(fc.nat(), { maxLength: 50 }) }),
    hover: fc.option(frame),
    selected: fc.option(
      fc.record({
        frames: fc.array(frame, { minLength: 1, maxLength: 50 }),
        parent: fc.option(frame),
        size: fc.option(fc.record({ w: side, h: side })),
      }),
    ),
  }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constant("spaced"),
    box: fc.option(
      fc.record({
        sha256: fc.constant(SHA),
        at: fc.nat(),
        frame,
        seen: frame,
        over: fc.boolean(),
        spaces: fc.array(
          fc.record({
            is: fc.constantFrom(...ELEMENT_SPACES),
            x: length,
            y: length,
            w: side,
            h: side,
          }),
          { maxLength: CHANNEL_LIMITS.spaces + 1 },
        ),
        gap: fc.record({ row: side, column: side }),
        radius: fc.option(side),
      }),
    ),
  }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constantFrom("press", "move", "release", "menu"),
    x: fc.double({ min: -1e6, max: 1e6, noNaN: true }),
    y: fc.double({ min: -1e6, max: 1e6, noNaN: true }),
    shift: fc.boolean(),
    ctrl: fc.boolean(),
    meta: fc.boolean(),
    alt: fc.boolean(),
  }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constant("wheel"),
    x: length,
    y: length,
    shift: fc.boolean(),
    ctrl: fc.boolean(),
    meta: fc.boolean(),
    alt: fc.boolean(),
    dx: length,
    dy: length,
    mode: fc.constantFrom(0, 1, 2),
  }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constantFrom("picked", "screen", "escape", "moved", "close"),
  }),
  fc.record(
    {
      v: fc.constant(1 as const),
      type: fc.constant("open"),
      path: fc.constantFrom("home.html", "a/b.html", "../home.html", "https://a.test/home.html"),
      transition: fc.oneof(fc.constantFrom(...SCREEN_TRANSITIONS), fc.string()),
      over: fc.oneof(fc.constantFrom(...SCREEN_SIDES), fc.string()),
      when: fc.oneof(stateName, fc.string()),
    },
    { requiredKeys: ["v", "type", "path"] },
  ),
  fc.record({ v: fc.constant(1 as const), type: fc.constant("stands"), at: frame }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constant("shown"),
    when: fc.option(stateName),
  }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constant("state"),
    n: fc.nat(),
    changes: fc.dictionary(
      fc.oneof(fc.stringMatching(/^[a-z]{1,8}$/), fc.constantFrom("__proto__", "constructor", "")),
      fc.option(fc.string({ maxLength: 200 })),
      { maxKeys: CHANNEL_LIMITS.stateKeys + 2 },
    ),
  }),
  fc.record({ v: fc.constant(1 as const), type: fc.constant("editing"), on: fc.boolean() }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constant("updated"),
    n: fc.nat(),
    done: fc.boolean(),
    moved: fc.boolean(),
    scroll: fc.record({ x: fc.nat(1000), y: fc.nat(1000) }),
  }),
  fc.record({ v: fc.constant(1 as const), type: fc.constant("painted"), n: fc.nat() }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constant("key"),
    key: fc.constantFrom(...TOOL_LETTERS),
  }),
  fc.record({ v: fc.constant(1 as const), type: fc.constant("palette") }),
  fc.record({
    v: fc.constant(1 as const),
    type: fc.constant("edits"),
    sha256: fc.constant(SHA),
    edits: fc.array(
      fc.record({ kind: fc.constant("text"), at: fc.nat(), text: fc.string({ maxLength: 200 }) }),
      { minLength: 1, maxLength: 50 },
    ),
  }),
);

describe("a screen's channel", () => {
  it("gives a document its port, and what it says there is heard", async () => {
    const one = await page();
    expect(one.greeted).toEqual([{ type: "boardy:port", v: 1 }]);
    one.ports[0]?.postMessage({ v: 1, type: "press", ...where });
    await portsRead();
    expect(one.heard).toEqual([{ v: 1, type: "press", ...where }]);
    one.channel.close();
  });

  it("closes the port of the document before when a page says ready again", async () => {
    const one = await page();
    one.channel.open(one.window);
    one.ports[0]?.postMessage({ v: 1, type: "escape" });
    one.ports[1]?.postMessage({ v: 1, type: "picked" });
    await portsRead();
    expect(one.heard.map((m) => m.type)).toEqual(["picked"]);
    one.channel.close();
  });

  it("drops an unknown type, version or field, a key that is no tool's, a path that is no screen's", async () => {
    const one = await page();
    for (const data of [
      null,
      "press",
      { type: "press", ...where },
      { v: 2, type: "escape" },
      { v: 1, type: "top" },
      { v: 1, type: "escape", more: 1 },
      { v: 1, type: "press", ...where, x: Number.NaN },
      { v: 1, type: "press", ...where, x: Number.POSITIVE_INFINITY },
      { v: 1, type: "key", key: "Delete" },
      { ...outline, hover: { x: 0, y: 0, w: -1, h: 1 } },
      { ...outline, label: "<b>" },
      { ...outline, at: { hover: -1, selected: [] } },
      { ...outline, at: { hover: null, selected: Array.from({ length: 51 }, (_, i) => i) } },
      { v: 1, type: "updated", n: 1, done: false, moved: false, scroll: { x: 0, y: "0" } },
      { v: 1, type: "open", path: "../secret.html" },
      { v: 1, type: "edits", sha256: "x", edits: [{ kind: "remove", at: 1 }] },
      { v: 1, type: "edits", sha256: SHA, edits: [{ kind: "script", at: 1 }] },
    ])
      one.ports[0]?.postMessage(data);
    await portsRead();
    expect(one.heard).toEqual([]);
    expect(one.floods()).toBe(0);
    one.channel.close();
  });

  it("ends a page that floods its port, and hears nothing more of it, a new port included", async () => {
    const one = await page();
    for (let n = 0; n < CHANNEL_LIMITS.messagesPerSecond * 3; n++)
      one.ports[0]?.postMessage({ v: 1, type: "move", ...where });
    await portsRead();
    expect(one.floods()).toBe(1);
    const before = one.heard.length;
    expect(before).toBeLessThan(CHANNEL_LIMITS.messagesPerSecond * 2);
    one.channel.open(one.window);
    expect(one.ports).toHaveLength(1);
    expect(one.channel.admits()).toBe(false);
  });

  it("ends a page that says ready without end: a new port brings no new allowance", async () => {
    const one = await page();
    for (let n = 0; n < CHANNEL_LIMITS.messagesPerSecond * 3; n++)
      if (one.channel.admits()) one.channel.open(one.window);
    expect(one.floods()).toBe(1);
  });

  it("ends a page that sends its edits in a burst, or a message past its weight", async () => {
    const edit = { v: 1, type: "edits", sha256: SHA, edits: [{ kind: "remove", at: 1 }] };
    const burst = await page();
    for (let n = 0; n < CHANNEL_LIMITS.editsPerSecond + 1; n++) burst.ports[0]?.postMessage(edit);
    await portsRead();
    expect(burst.heard).toHaveLength(CHANNEL_LIMITS.editsPerSecond);
    expect(burst.floods()).toBe(1);
    const cyclic: Record<string, unknown> = { v: 1, type: "escape" };
    cyclic.self = cyclic;
    for (const heavy of [
      { v: 1, type: "escape", more: "x".repeat(CHANNEL_LIMITS.message) },
      { v: 1, type: "escape", more: new Array(CHANNEL_LIMITS.message).fill(0) },
      { v: 1, type: "escape", more: new ArrayBuffer(8) },
      { v: 1, type: "edits", sha256: SHA, edits: "x".repeat(CHANNEL_LIMITS.edits) },
      { v: 1, type: "edits", sha256: SHA, edits: new Array(2 ** 22) },
      cyclic,
    ]) {
      const one = await page();
      one.ports[0]?.postMessage(heavy);
      await portsRead();
      expect(one.heard).toEqual([]);
      expect(one.floods()).toBe(1);
    }
  });

  it("takes the largest edit a page may make", async () => {
    const one = await page();
    const html = "x".repeat(50_000);
    const edits = Array.from({ length: 50 }, (_, at) => ({ kind: "html", at, html }));
    one.ports[0]?.postMessage({ v: 1, type: "edits", sha256: SHA, edits });
    await portsRead();
    expect(one.heard).toHaveLength(1);
    one.channel.close();
  });

  it("tries at random every message of the list", () => {
    const tried = new Set(fc.sample(message, 2000).map((one) => one.type));
    expect([...tried].sort()).toEqual(
      screenMessageSchema.options.map((one) => one.shape.type.value).sort(),
    );
  });

  it("fuzzed, never throws, and hands on what its schema reads as sent, that alone", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            message,
            // Near misses: a message of the list with a field taken, changed or added.
            fc
              .tuple(
                message,
                fc.constantFrom("v", "type", "x", "on", "key", "edits"),
                fc.jsonValue(),
              )
              .map(([sent, key, value]) => ({ ...sent, [key]: value })),
            fc.anything({ withDate: true, withMap: true, withSet: true, withTypedArray: true }),
          ),
          { maxLength: 5 },
        ),
        async (sent) => {
          const one = await page();
          const posted: unknown[] = [];
          for (const data of sent)
            try {
              one.ports[0]?.postMessage(data);
              posted.push(structuredClone(data));
            } catch {
              // What no page can post either.
            }
          await portsRead();
          for (const got of one.heard)
            expect(screenMessageSchema.safeParse(got).success).toBe(true);
          const right = posted.filter((data) => screenMessageSchema.safeParse(data).success);
          if (one.floods() === 0) expect(one.heard).toHaveLength(right.length);
          one.channel.close();
        },
      ),
      { numRuns: 150 },
    );
  });
});
