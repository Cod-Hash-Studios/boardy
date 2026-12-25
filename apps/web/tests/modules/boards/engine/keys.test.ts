import { describe, expect, it } from "bun:test";
import { chordOf } from "@/modules/boards/engine/keys";

describe("BRD-26: the chords, per platform and per layout", () => {
  const key = (k: string, code: string, mods: Partial<KeyboardEvent> = {}) => ({
    key: k,
    code,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  });
  const table: [string, ReturnType<typeof key>, boolean, string | null][] = [
    ["⌘Z on a Mac", key("z", "KeyZ", { metaKey: true }), true, "undo"],
    ["⇧⌘Z on a Mac", key("Z", "KeyZ", { metaKey: true, shiftKey: true }), true, "redo"],
    ["Ctrl+Z on a Mac, nothing done", key("z", "KeyZ", { ctrlKey: true }), true, "stop"],
    ["⌘Y on a Mac, nothing done", key("y", "KeyY", { metaKey: true }), true, "stop"],
    ["Ctrl+Z elsewhere", key("z", "KeyZ", { ctrlKey: true }), false, "undo"],
    ["Ctrl+Y elsewhere", key("y", "KeyY", { ctrlKey: true }), false, "redo"],
    ["Ctrl+Shift+Z elsewhere", key("Z", "KeyZ", { ctrlKey: true, shiftKey: true }), false, "redo"],
    ["AZERTY's Z, on the W key's place", key("z", "KeyW", { ctrlKey: true }), false, "undo"],
    [
      "AZERTY's W, on the Z key's place: nothing done",
      key("w", "KeyZ", { ctrlKey: true }),
      false,
      "stop",
    ],
    ["QWERTZ's Z, on the Y key's place", key("z", "KeyY", { metaKey: true }), true, "undo"],
    ["QWERTZ's Y, on the Z key's place", key("y", "KeyZ", { ctrlKey: true }), false, "redo"],
    ["a Z alone", key("z", "KeyZ"), true, null],
    ["⌥⌘Z", key("z", "KeyZ", { metaKey: true, altKey: true }), true, "stop"],
  ];
  for (const [name, event, onMac, chord] of table)
    it(name, () => expect(chordOf(event, onMac)).toBe(chord as never));
});
