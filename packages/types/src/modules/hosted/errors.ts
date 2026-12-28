import type { ErrorStatus } from "../../api";

export const HOSTED_ERRORS = {
  /** This deployment hosts no agent: nothing of it is served. */
  HOSTED_AGENT_OFF: 404,
  /** Part of the code alone was pasted: the same sign-in still waits for the whole. */
  HOSTED_CODE_INCOMPLETE: 400,
  /** Refused by the provider, or the sign-in it answers is over: another begins. */
  HOSTED_CODE_REFUSED: 400,
} as const satisfies Record<string, ErrorStatus | null>;
