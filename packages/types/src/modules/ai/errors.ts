import type { ErrorStatus } from "../../api";

export const AI_ERRORS = {
  AI_PROPOSAL_NOT_FOUND: 404,
  /** Already decided, or never reached `proposed`. */
  AI_PROPOSAL_CLOSED: 409,
  /** The row moved past the revision the model read, so a new proposal is needed. */
  AI_PROPOSAL_STALE: 409,
} as const satisfies Record<string, ErrorStatus | null>;
