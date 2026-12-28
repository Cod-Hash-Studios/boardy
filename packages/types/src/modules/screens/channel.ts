import { z } from "zod";
import { editScreenSchema, SCREEN_PATH_PATTERN } from "./inputs";

/**
 * What a screen's page and the board say to each other over the port of each document
 * (`docs/decisions/0032-a-screen-is-held-by-its-mode-and-speaks-over-one-checked-port.md`): the one
 * list both sides read. A page is untrusted code: a message that parses is well formed, never true.
 */
export const CHANNEL_VERSION = 1;

export const CHANNEL_LIMITS = {
  /** A message's weight, an edit's apart: its characters and its values, as `weighs()` counts them. */
  message: 4096,
  /** An edit's: its fifty changes at their longest fit in it, and nothing much larger. */
  edits: 50 * 51_000,
  messagesPerSecond: 600,
  editsPerSecond: 5,
  /**
   * What a prototype's screens share (PRO-16): the characters of all its keys and values, so all of
   * it fits in one message, and how many keys, which is also the most one message changes.
   */
  state: 3500,
  stateKeys: 32,
  /** How many elements of a page are chosen at once. */
  chosen: 50,
  /** How many spaces of an element are told: its four sides, and the gaps between what it holds. */
  spaces: 24,
  /** How long the board waits for an answer it asked a page for. */
  answerMs: 2000,
} as const;

/** The letters that pick a tool: beside the palette's chord, all a page hands the board of its keyboard. */
export const TOOL_LETTERS = ["v", "h", "f", "r", "o", "d", "l", "a", "p", "t", "c"] as const;

/** How the screen a link opens takes the place of its own (PRO-14): as the player sees fit without one. */
export const SCREEN_TRANSITIONS = ["fade", "push", "back", "none"] as const;
export type ScreenTransition = (typeof SCREEN_TRANSITIONS)[number];

/** Where the screen a link opens lies over its own (PRO-15). */
export const SCREEN_SIDES = ["center", "bottom", "left", "right"] as const;
export type ScreenSide = (typeof SCREEN_SIDES)[number];

/** The state a page is laid in, and what one of its others is called (PRO-23). */
export const BASE_STATE = "base";
export const SCREEN_STATE_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const stateName = z.string().regex(SCREEN_STATE_PATTERN);

/** The spaces of an element set by hand on the board: `gap` along each way it lays what it holds. */
export const ELEMENT_SPACES = [
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "row-gap",
  "column-gap",
] as const;

/** What a value shared is called. */
export const STATE_KEY = /^[a-z][\w.-]{0,63}$/i;

/**
 * By hand, since a page may say so 600 times a second: it stops at the first key too many, where a
 * record's schema reads them all.
 */
function isStateChanges(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  let keys = 0;
  for (const key in value) {
    const text = (value as Record<string, unknown>)[key];
    if (++keys > CHANNEL_LIMITS.stateKeys || !STATE_KEY.test(key)) return false;
    if (text !== null && !(typeof text === "string" && text.length <= CHANNEL_LIMITS.state))
      return false;
  }
  return true;
}

const v = z.literal(CHANNEL_VERSION);
/** A length in the page's pixels, far past any screen's: a page that names more is not measuring. */
const length = z.number().min(-1_000_000).max(1_000_000);
const flag = z.boolean();
const side = length.nonnegative();
/** Where a part of the page shows, from its top left corner. */
const frame = z.strictObject({ x: length, y: length, w: side, h: side });
/** An element's place in the file its page shows. */
const place = z.int().nonnegative();
const pointer = { v, x: length, y: length, shift: flag, ctrl: flag, meta: flag, alt: flag };

export const screenMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...pointer, type: z.literal("press") }),
  z.strictObject({ ...pointer, type: z.literal("move") }),
  z.strictObject({ ...pointer, type: z.literal("release") }),
  z.strictObject({ ...pointer, type: z.literal("menu") }),
  z.strictObject({
    ...pointer,
    type: z.literal("wheel"),
    dx: length,
    dy: length,
    /** `WheelEvent.deltaMode`: pixels, lines or pages. */
    mode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  }),
  /** An element of the page selected; none, the screen itself; its words being typed, or kept. */
  z.strictObject({ v, type: z.literal("picked") }),
  z.strictObject({ v, type: z.literal("screen") }),
  z.strictObject({ v, type: z.literal("editing"), on: flag }),
  z.strictObject({ ...editScreenSchema.shape, v, type: z.literal("edits") }),
  /**
   * What is outlined in the page, for the board to draw: under the pointer, and selected, one with
   * the element that holds it and its size, none while its words are typed. The parts one sees: cut
   * by what crops them. `at` names the same elements in the file of that SHA-256, out of view too.
   */
  z.strictObject({
    v,
    type: z.literal("outlined"),
    sha256: editScreenSchema.shape.sha256.nullable(),
    at: z.strictObject({
      hover: place.nullable(),
      selected: z.array(place).max(CHANNEL_LIMITS.chosen),
    }),
    hover: frame.nullable(),
    selected: z
      .strictObject({
        frames: z.array(frame).min(1).max(CHANNEL_LIMITS.chosen),
        parent: frame.nullable(),
        size: z.strictObject({ w: side, h: side }).nullable(),
      })
      .nullable(),
  }),
  /**
   * The spaces of the element selected alone, where the page lays them, for the board's handles
   * (BRD-67). None of one that is turned, scaled, locked, a line's own or a part's, nor while its
   * words are typed.
   */
  z.strictObject({
    v,
    type: z.literal("spaced"),
    box: z
      .strictObject({
        sha256: editScreenSchema.shape.sha256,
        at: place,
        frame,
        /** The part of it one sees. */
        seen: frame,
        /** The pointer is over it, or over what it holds. */
        over: flag,
        /** Each as wide as it is worth, and shown only where it is what stands there. */
        spaces: z
          .array(z.strictObject({ is: z.enum(ELEMENT_SPACES), ...frame.shape }))
          .max(CHANNEL_LIMITS.spaces),
        /** Its two gaps, written as one value. */
        gap: z.strictObject({ row: side, column: side }),
        /** Its four corners' alike; `null` where they differ, or round nothing one sees. */
        radius: side.nullable(),
      })
      .nullable(),
  }),
  /**
   * The file written since, shown in place or not (`update`), and where the page is scrolled.
   * `moved`: a change of its own moved its elements' places in the file, which it no longer knows.
   */
  z.strictObject({
    v,
    type: z.literal("updated"),
    n: z.int().nonnegative(),
    done: flag,
    moved: flag,
    scroll: z.strictObject({ x: length, y: length }),
  }),
  /** It has painted, asked by `paint` with the same `n`. */
  z.strictObject({ v, type: z.literal("painted"), n: z.int().nonnegative() }),
  z.strictObject({ v, type: z.literal("key"), key: z.enum(TOOL_LETTERS) }),
  /** ⌘K or Ctrl+K pressed in a page not in use: the board's palette is asked for (BRD-63). */
  z.strictObject({ v, type: z.literal("palette") }),
  z.strictObject({ v, type: z.literal("escape") }),
  /** The pointer handed to the page moved in it: no wheel begun in another goes on. */
  z.strictObject({ v, type: z.literal("moved") }),
  /** A link of the page to another screen of its board (PRO-02). A word of no list opens it as none. */
  z.strictObject({
    v,
    type: z.literal("open"),
    path: z.string().regex(SCREEN_PATH_PATTERN),
    transition: z.enum(SCREEN_TRANSITIONS).optional().catch(undefined),
    over: z.enum(SCREEN_SIDES).optional().catch(undefined),
    /** The state it opens in (`#<state>`), whether or not that screen has it. */
    when: stateName.optional().catch(undefined),
  }),
  /** The page shows another of its own states (PRO-23), its base as `null`. */
  z.strictObject({ v, type: z.literal("shown"), when: stateName.nullable() }),
  /**
   * On show in the player, where the page stands in its window: its scroll, the width it is laid in
   * and its whole height, which the remarks laid over it follow (PRO-28).
   */
  z.strictObject({ v, type: z.literal("stands"), at: frame }),
  /** Laid over another, the page asks to be taken away (PRO-15). */
  z.strictObject({ v, type: z.literal("close") }),
  /**
   * What the page changed of what the prototype's screens share (PRO-16), each value as its JSON
   * text, which the board keeps and never reads; `null` takes one out. `n` counts the page's words.
   */
  z.strictObject({
    v,
    type: z.literal("state"),
    n: z.int().nonnegative(),
    changes: z.custom<Readonly<Record<string, string | null>>>(isStateChanges),
  }),
]);
export type ScreenMessage = z.infer<typeof screenMessageSchema>;
/** What a link of a page asks. */
export type ScreenLink = Omit<Extract<ScreenMessage, { type: "open" }>, "v" | "type">;

/** Declarations of an inline style, by property. */
export type StyleValues = Readonly<Record<string, string | null>>;

/** What the board tells a page, `v` added as it is sent. */
export type ScreenCommand =
  /** The pointer is over the page, there in it, to edit it or to play it; or it left. */
  | { type: "glance"; on: true; edit: boolean; at: { x: number; y: number } | null }
  | { type: "glance"; on: false }
  | { type: "scale"; scale: number }
  | { type: "use"; on: boolean }
  | { type: "unpick" }
  | { type: "sha"; sha256: string }
  /**
   * Elements the board's own panel names by their places in the file of that SHA-256, which a page
   * showing another leaves alone: selected; outlined as under the pointer; dressed with values not
   * written yet (`null` takes one out), until others come, none (`values: null`), or the file.
   */
  | { type: "pick"; sha256: string; at: readonly number[] }
  | { type: "hover"; sha256: string; at: number | null }
  | { type: "preview"; sha256: string; at: readonly number[]; values: StyleValues | null }
  /**
   * The page's file was written: it takes it in place where it can, and answers `updated` with the
   * same `n`. `again`: it is to be laid again whatever it holds. `refused`: its last change was not
   * written, so its words are sent again against that file.
   */
  | { type: "update"; n: number; url: string; again: boolean; refused: boolean }
  /**
   * The page is in the view: it answers `painted` with the same `n` once what it shows there is
   * painted, all it loads among it (`whole`), or as it stands; at once if it `stayed` in the view
   * since it last did.
   */
  | { type: "paint"; n: number; whole: boolean; stayed: boolean }
  /** Where the page before it was scrolled. */
  | { type: "scroll"; x: number; y: number }
  /** The state the page is to show, its base as `null` (PRO-23): one it has not changes nothing. */
  | { type: "show"; when: string | null }
  /** Loaded ahead of its turn, the page is on show in the player now; not by the way back, from its top. */
  | { type: "enter"; back: boolean }
  /** All that the prototype's screens share, and the last word of this page it holds (`n`). */
  | { type: "state"; seen: number; values: Readonly<Record<string, string>> };
