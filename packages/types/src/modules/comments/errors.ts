import type { ErrorStatus } from "../../api";

export const COMMENTS_ERRORS = {
  /** A thread on a screen the caller cannot reach answers as one that does not exist (0013). */
  THREAD_NOT_FOUND: 404,
  /** A thread is handed to one of the person's own links, never to someone else's (CMT-04). */
  AGENT_LINK_NOT_YOURS: 403,
  /** Only the agent holding a thread says it handled (CMT-06). */
  THREAD_NOT_HANDED_TO_YOU: 403,
} as const satisfies Record<string, ErrorStatus | null>;
