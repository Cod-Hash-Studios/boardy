/**
 * How a version came to be (HIS-01): an agent's pass ended, half an hour passed after the last
 * change by hand, a person named the board's state, a restore kept what it replaced, or a person
 * said the board, a section or a screen is delivered (HIS-08).
 */
export const VERSION_KINDS = ["pass", "pause", "named", "restore", "delivered"] as const;
export type VersionKind = (typeof VERSION_KINDS)[number];

/**
 * A version's screen against the board now (HIS-02): the same file still shown, one rewritten
 * since, or one the board no longer shows.
 */
export const VERSION_SCREEN_STATES = ["same", "changed", "gone"] as const;
