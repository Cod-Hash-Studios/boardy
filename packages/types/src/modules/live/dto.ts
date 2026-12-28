import { z } from "zod";
import { LIVE_LIMITS } from "./limits";

/** A page's coordinates, bounded so no client sends a place no screen could reach. */
const coordinate = z.number().min(-1e7).max(1e7);

export const livePointSchema = z.object({ x: coordinate, y: coordinate });
export type LivePoint = z.infer<typeof livePointSchema>;

const span = z.number().min(0).max(1e8);
/** The part of a page a tab shows: its corner and its size, in the page's coordinates. */
export const liveViewSchema = livePointSchema.extend({ w: span, h: span });
export type LiveView = z.infer<typeof liveViewSchema>;

/**
 * What a person drags, as it moves: the roots of what they hold, moved by one offset from their
 * places on the page as stored. Each receiver moves their holdings with them, as the batch will.
 */
export const liveDragSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(LIVE_LIMITS.dragIds),
  dx: coordinate,
  dy: coordinate,
});
export type LiveDrag = z.infer<typeof liveDragSchema>;

/** Someone on the board: one per open tab, so two tabs of one person are two cursors, one avatar. */
export const livePersonSchema = z.object({
  /** Names this tab to the others; never the key it posts with. */
  connection: z.string(),
  userId: z.string(),
  name: z.string(),
  image: z.string().nullable(),
  /**
   * Someone reading the board by its public link (BRD-41): no account is known of them, so no
   * name and no picture, and `userId` names their tab alone.
   */
  visitor: z.boolean().optional(),
});
export type LivePerson = z.infer<typeof livePersonSchema>;

/** Why a room closed on a person: their access to the board is gone (a share withdrawn, the board deleted). */
export const LIVE_END_REASONS = ["ACCESS_ENDED"] as const;

/** What a room's `changed` names: a file of the board's synced folder. */
export const LIVE_CHANGED_SUBJECTS = ["screen", "part", "variables", "asset"] as const;
export type LiveChangedSubject = (typeof LIVE_CHANGED_SUBJECTS)[number];

/**
 * A screen an agent wrote (BRD-74): its file as stored, and the element of it that holds all that
 * changed, by its place in that file; `null` for the page itself.
 */
export const liveWrittenSchema = z.object({
  screenId: z.uuid(),
  sha256: z.string(),
  at: z.int().nonnegative().nullable(),
});
export type LiveWritten = z.infer<typeof liveWrittenSchema>;

/**
 * A board's room, as one tab hears it. `joined` first, with the key its moves are posted with;
 * then the others' `present`, `moved` and `left`, never its own; a `heartbeat` that says the
 * room still holds it; `changed` when a file of its synced folder is written. An agent link's room
 * hears no presence and has no key. Nothing of it is stored (nothing kept of who looked).
 */
export const liveEventSchema = z
  .discriminatedUnion("type", [
    z.object({
      type: z.literal("joined"),
      connection: z.string(),
      /** `null` for an agent link's room, a listener alone: it posts no moves. */
      key: z.string().nullable(),
      /** Its own person, whose other tabs it leaves undrawn. */
      userId: z.string(),
      /** A person not heard of for three of these has left. */
      heartbeatMs: z.int().positive(),
    }),
    z.object({
      type: z.literal("present"),
      person: livePersonSchema,
      pageId: z.uuid().nullable(),
      /** The screen they have before them in the prototype (BRD-73); absent for who has the board open. */
      plays: z.uuid().optional(),
    }),
    z.object({
      type: z.literal("moved"),
      connection: z.string(),
      pageId: z.uuid(),
      cursor: livePointSchema.nullable(),
      drag: liveDragSchema.nullable(),
      /** The part of the page its tab shows, when it changed: who follows this person shows the same. */
      view: liveViewSchema.optional(),
      /** The person its tab follows, or `null` once it follows no one, told when it changes (BRD-44). */
      follows: z.string().nullable().optional(),
      /** What its person selected, when it changed: drawn in their colour on the page (BRD-08). */
      selection: z.array(z.string()).max(LIVE_LIMITS.selectionShown).optional(),
      /** The screen its tab plays (BRD-73), with each move of a tab that plays the prototype. */
      plays: z.uuid().optional(),
    }),
    z.object({ type: z.literal("left"), connection: z.string() }),
    /** The room still holds the tab, and gives it the key its next moves are posted with. */
    z.object({ type: z.literal("heartbeat"), key: z.string().nullable() }),
    /**
     * A file of the board's synced folder written or deleted, after its write commits: its folder's
     * path (`home.html`, `parts/nav.html`, `variables.css`, `assets/logo.png`) and its new hash,
     * `null` once deleted.
     */
    z.object({
      type: z.literal("changed"),
      subject: z.enum(LIVE_CHANGED_SUBJECTS),
      path: z.string(),
      sha256: z.string().nullable(),
      written: liveWrittenSchema.optional(),
    }),
    z.object({ type: z.literal("ended"), reason: z.enum(LIVE_END_REASONS) }),
  ])
  .meta({ id: "LiveEvent" });
export type LiveEvent = z.infer<typeof liveEventSchema>;

/**
 * What the caller's own person has open on a board: the page, what they selected there and the part
 * in view, in the page's coordinates. `null` while no tab of theirs shows a board, or on a board
 * the caller does not reach.
 */
export const liveOpenSchema = z
  .object({
    open: z
      .object({
        boardId: z.uuid(),
        pageId: z.uuid(),
        selection: z.array(z.uuid()),
        view: liveViewSchema,
      })
      .nullable(),
  })
  .meta({ id: "LiveOpenDTO" });
export type LiveOpenDTO = z.infer<typeof liveOpenSchema>;
