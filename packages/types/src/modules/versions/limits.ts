/** A version's lengths and the history's bounds, read by the API and the history's panel alike. */
export const VERSION_LIMITS = {
  name: 80,
  nameMin: 1,
  /** Versions one read of a board's history answers, the newest first. */
  listed: 200,
  /** The newest of them one screen is followed through (HIS-09). */
  ofScreen: 30,
  /** Days an automatic version is listed and kept; a named one stays as long as the board (HIS-07). */
  automaticDays: 30,
  /** Minutes with no change by hand before the board's state is kept as a version (HIS-01). */
  pauseMinutes: 30,
  /** Minutes with no write of its link before an agent's pass is over, and kept as one version (AGT-09). */
  passIdleMinutes: 5,
} as const;
