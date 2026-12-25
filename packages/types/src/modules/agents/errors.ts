import type { ErrorStatus } from "../../api";

export const AGENTS_ERRORS = {
  /** A link withdrawn, or of a membership the person no longer holds: its token opens nothing. */
  AGENT_LINK_REVOKED: 401,
  /** The route asks a capability the link does not hold; the answer names it. */
  AGENT_CAPABILITY_MISSING: 403,
  /** A link this person may not see answers as one that does not exist (0013). */
  AGENT_LINK_NOT_FOUND: 404,
  /** The person holds `AGENT_LINK_LIMITS.perPerson` live links in the organization already. */
  AGENT_LINK_LIMIT_REACHED: 403,
  /** The client id is not one the API signed, or the address it asks to be sent back to is not its own. */
  CONNECTOR_CLIENT_INVALID: 400,
} as const satisfies Record<string, ErrorStatus | null>;
