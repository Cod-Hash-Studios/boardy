import { z } from "zod";
import { BOARD_LIMITS } from "../boards/limits";
import { liveDragSchema, livePointSchema, liveViewSchema } from "./dto";
import { LIVE_LIMITS } from "./limits";

/**
 * What a person looks at on their own board: the page open, the selection, the part in view. Kept
 * for `agents`' `context` tool, which their own caller alone reads; the part in view is also told
 * to the board's room, so who follows them shows the same (BRD-08).
 */
export const liveContextSchema = z.object({
  selection: z.array(z.uuid()).max(LIVE_LIMITS.selection),
  view: liveViewSchema,
});
export type LiveContext = z.infer<typeof liveContextSchema>;

/**
 * A tab's cursor and drag on the page open, posted with the key its room gave it. `context`
 * only when it changed.
 */
export const liveMovesSchema = z.object({
  key: z.string().min(32).max(512),
  pageId: z.uuid(),
  cursor: livePointSchema.nullable(),
  drag: liveDragSchema.nullable(),
  context: liveContextSchema.optional(),
  /**
   * The person this tab follows, `null` once it follows no one: told to the room when it changes,
   * so two people never lead each other (BRD-44).
   */
  follows: z.uuid().nullable().optional(),
  /** The screen before the person, from a tab that plays the prototype (BRD-73). */
  plays: z.uuid().optional(),
});
export type LiveMovesInput = z.infer<typeof liveMovesSchema>;

/**
 * Who reads a board by its public link says they are there (BRD-41), every
 * `LIVE_LIMITS.visitEveryMs`, and once more as they leave. Who plays its prototype, by that link or
 * by a published prototype's address, names the screen before them too, as it changes (BRD-73): one
 * the token does not show is told to no one. `visitor` names their tab, made by
 * their browser: letters and digits alone, so it is never a tab's own name in the room.
 */
export const publicPresenceSchema = z.object({
  token: z.string().min(BOARD_LIMITS.publicTokenMin).max(BOARD_LIMITS.publicTokenMax),
  visitor: z.string().regex(/^[A-Za-z0-9]{16,40}$/),
  leaving: z.boolean().optional(),
  plays: z.uuid().optional(),
});
export type PublicPresenceInput = z.infer<typeof publicPresenceSchema>;

/**
 * A visitor's cursor on the page they read by the public link, posted as a tab's moves are (BRD-08):
 * those on the board see it, named a visitor; the visitor hears nothing back.
 */
export const publicMovesSchema = z.object({
  token: publicPresenceSchema.shape.token,
  visitor: publicPresenceSchema.shape.visitor,
  pageId: z.uuid(),
  cursor: livePointSchema.nullable(),
});
export type PublicMovesInput = z.infer<typeof publicMovesSchema>;
