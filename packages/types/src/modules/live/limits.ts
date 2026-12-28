/** What a board's live room carries, read by the API and the editor alike (BRD-08). */
export const LIVE_LIMITS = {
  /** A client sends its cursor and its drag at most this often: the plan's 20 a second. */
  sendEveryMs: 50,
  /** Moves one connection may post a second, with room for a burst after a pause. */
  movesPerSecond: 30,
  /**
   * The places a drag names, which with the selection below must fit one Postgres notify (8000
   * bytes, `apps/api/src/modules/live/room.ts`): the roots of what moves, whose holdings follow. Past this, the drag
   * goes unseen until its batch lands (BRD-07).
   */
  dragIds: 150,
  /** How often the page of a public link says its reader is there: a heartbeat's period (BRD-41). */
  visitEveryMs: 10_000,
  /** A visitor who goes through a prototype's screens says the one before them at most this often (BRD-73). */
  playEveryMs: 1000,
  /** The selection a person's context keeps, for `agents`' `context` tool. */
  selection: 150,
  /**
   * The selection told to the others with a move, drawn in its person's colour: its first ones, so
   * with a drag's places it still fits one notify.
   */
  selectionShown: 60,
} as const;
