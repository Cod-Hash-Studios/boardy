/** A comment's lengths, read by the API and the thread's field alike. */
export const COMMENT_LIMITS = {
  body: 4000,
  bodyMin: 1,
  /** Threads one read of a board answers, the newest first: past it, the oldest resolved ones wait. */
  listed: 500,
} as const;
