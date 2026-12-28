/** What a key press asks of the board's history, or `stop` for one the board takes and does nothing of. */
export type Chord = "undo" | "redo" | "stop";

/** A Mac, an iPad or an iPhone with a keyboard: ⌘ undoes (BRD-26). */
export function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return /^(Mac|iPad|iPhone|macOS)/i.test(data?.platform || navigator.platform || "");
}

/**
 * A text field holds its own keys, its own undo among them (BRD-26): an input, a text area, a
 * select, anything editable, the board's own words and names included.
 */
export function isField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

/**
 * The board's chords: ⌘Z and ⇧⌘Z on a Mac, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z elsewhere, matched on
 * the letter the key prints (AZERTY's and QWERTZ's Z and Y). Any other chord of Z or Y with ⌘ or
 * Ctrl, by its letter or by its place (`code`), is `stop`: nothing done.
 */
export function chordOf(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  mac: boolean,
): Chord | null {
  if (!event.metaKey && !event.ctrlKey) return null;
  const key = event.key.toLowerCase();
  const letter = key === "z" || key === "y";
  const place = event.code === "KeyZ" || event.code === "KeyY";
  if (!letter && !place) return null;
  const command = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!letter || !command || event.altKey) return "stop";
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return !mac && !event.shiftKey ? "redo" : "stop";
}

/** ⌘K, Ctrl+K off a Mac: the palette's (BRD-63), and the link's of the words selected on the board. */
export function isCommandK(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  mac: boolean,
): boolean {
  const command = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return command && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k";
}

/** ⇧I: the library's (LIB-15), a letter of a field's while one is typed in. */
export const isShiftI = (
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "target">,
): boolean =>
  event.shiftKey &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.altKey &&
  event.key.toLowerCase() === "i" &&
  !isField(event.target);

/** A shortcut as the platform writes it, for a tooltip, and as `aria-keyshortcuts` names it. */
export function shortcutOf(chord: "undo" | "redo", mac: boolean): { label: string; aria: string } {
  if (mac)
    return chord === "undo"
      ? { label: "⌘Z", aria: "Meta+Z" }
      : { label: "⇧⌘Z", aria: "Shift+Meta+Z" };
  return chord === "undo"
    ? { label: "Ctrl+Z", aria: "Control+Z" }
    : { label: "Ctrl+Y", aria: "Control+Y Control+Shift+Z" };
}

/**
 * The board's shortcuts as each platform writes them, what the shortcuts' dialog reads: the tools'
 * letters (`board-tools.tsx`'s `TOOLS`).
 */
export const TOOL_SHORTCUTS = [
  { id: "select", keys: { mac: ["V"], other: ["V"] } },
  { id: "hand", keys: { mac: ["H"], other: ["H"] } },
  { id: "section", keys: { mac: ["F"], other: ["F"] } },
  { id: "rectangle", keys: { mac: ["R"], other: ["R"] } },
  { id: "ellipse", keys: { mac: ["O"], other: ["O"] } },
  { id: "diamond", keys: { mac: ["D"], other: ["D"] } },
  { id: "line", keys: { mac: ["L"], other: ["L"] } },
  { id: "arrow", keys: { mac: ["A"], other: ["A"] } },
  { id: "pencil", keys: { mac: ["P"], other: ["P"] } },
  { id: "text", keys: { mac: ["T"], other: ["T"] } },
  { id: "lasso", keys: { mac: ["Q"], other: ["Q"] } },
  { id: "eraser", keys: { mac: ["E"], other: ["E"] } },
] as const;

/** Those of what is done on the board, which the menus, the palette and the dialog name alike. */
export const ACT_SHORTCUTS = {
  fit: { mac: ["⇧", "1"], other: ["Shift", "1"] },
  fitSelection: { mac: ["⇧", "2"], other: ["Shift", "2"] },
  group: { mac: ["⌘", "G"], other: ["Ctrl", "G"] },
  ungroup: { mac: ["⇧", "⌘", "G"], other: ["Ctrl", "Shift", "G"] },
  front: { mac: ["⌥", "⌘", "]"], other: ["Ctrl", "Alt", "]"] },
  forward: { mac: ["⌘", "]"], other: ["Ctrl", "]"] },
  backward: { mac: ["⌘", "["], other: ["Ctrl", "["] },
  back: { mac: ["⌥", "⌘", "["], other: ["Ctrl", "Alt", "["] },
  lock: { mac: ["⇧", "⌘", "L"], other: ["Ctrl", "Shift", "L"] },
  remove: { mac: ["⌫"], other: ["⌫"] },
  palette: { mac: ["⌘", "K"], other: ["Ctrl", "K"] },
  library: { mac: ["⇧", "I"], other: ["Shift", "I"] },
} as const;

/** Play's own keys: the space bar alone is the hand's. */
export const PLAY_KEYS = { mac: ["⇧", "Space"], other: ["Shift", "Space"] } as const;
export const isPlay = ({ key, shiftKey, metaKey, ctrlKey, altKey, repeat }: KeyboardEvent) =>
  key === " " && shiftKey && !(metaKey || ctrlKey || altKey || repeat);

/** The history's chords (`shortcutOf()`), the view's keys, the removal's and the palette's. */
export const BOARD_SHORTCUTS = [
  { id: "undo", keys: { mac: ["⌘", "Z"], other: ["Ctrl", "Z"] } },
  { id: "redo", keys: { mac: ["⇧", "⌘", "Z"], other: ["Ctrl", "Y"] } },
  { id: "fit", keys: ACT_SHORTCUTS.fit },
  { id: "zoomIn", keys: { mac: ["⌘", "+"], other: ["Ctrl", "+"] } },
  { id: "zoomOut", keys: { mac: ["⌘", "−"], other: ["Ctrl", "−"] } },
  { id: "remove", keys: ACT_SHORTCUTS.remove },
  { id: "palette", keys: ACT_SHORTCUTS.palette },
  { id: "library", keys: ACT_SHORTCUTS.library },
  { id: "play", keys: PLAY_KEYS },
] as const;

/** A shortcut's keys, by platform. */
export type Keys = { readonly mac: readonly string[]; readonly other: readonly string[] };

/** A shortcut in one word, as a menu names it: `⇧⌘G`, `Ctrl+Shift+G`. */
export const written = ({ mac, other }: Keys, isOnMac: boolean): string =>
  isOnMac ? mac.join("") : other.join("+");

/** Those of the words typed on the board: how the part selected is written. */
export const WORDS_SHORTCUTS = [
  { id: "bold", keys: { mac: ["⌘", "B"], other: ["Ctrl", "B"] } },
  { id: "italic", keys: { mac: ["⌘", "I"], other: ["Ctrl", "I"] } },
  { id: "strike", keys: { mac: ["⇧", "⌘", "X"], other: ["Ctrl", "Shift", "X"] } },
  { id: "code", keys: { mac: ["⌘", "E"], other: ["Ctrl", "E"] } },
  { id: "link", keys: { mac: ["⌘", "K"], other: ["Ctrl", "K"] } },
] as const;
