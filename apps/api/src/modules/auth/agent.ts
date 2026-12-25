import type { AgentCapability } from "@app/types/modules/agents/enums";
import { forbidden, rateLimited } from "../../common/errors";
import type { AgentScope } from "../../common/reach";
import type { AuthUser } from "../../types";
import { spendBuckets } from "../rate-limit";

/**
 * What the agent door turns a bearer into. Declared here,
 * below `routing`, which declares the hook `agents` fills, so `auth`'s bearer step reads it.
 */

export interface AgentLinkHeld {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly capabilities: readonly AgentCapability[];
  readonly scope: AgentScope;
}

/** A live link of a person who is a member under the membership it was made in. */
export interface AgentIdentity {
  readonly user: AuthUser;
  readonly link: AgentLinkHeld;
}

/** Why a token opens nothing: unknown, withdrawn or of a former membership, or of a non-member. */
export interface AgentRefusal {
  readonly refused: "unknown" | "revoked" | "not-member";
}

export interface AgentDoor {
  resolve(token: string, now: Date): Promise<AgentIdentity | AgentRefusal>;
  /**
   * The link by its id in its organization, read as `resolve` reads it, its use not recorded: a
   * bearer's room re-reads it each heartbeat.
   */
  standing(linkId: string, organizationId: string): Promise<AgentIdentity | AgentRefusal>;
}

/** The door a product without `agents` keeps: every bearer refused 401. */
export const refusingDoor: AgentDoor = {
  resolve: async () => ({ refused: "unknown" }),
  standing: async () => ({ refused: "unknown" }),
};

/** Refuses a link that does not hold the capability, in the one sentence every route says it with. */
export function requireCapability(
  link: Pick<AgentLinkHeld, "capabilities">,
  asked: AgentCapability,
): void {
  if (link.capabilities.includes(asked)) return;
  throw forbidden(
    `This agent link may not ${asked}: its person turns the capability on in the link`,
    "AGENT_CAPABILITY_MISSING",
  );
}

/** A link's write budget (§4): its own bucket, and its organization's above all its links. */
export const AGENT_BUDGET = {
  link: { policy: "agent-link", perMinute: 600, burst: 500 },
  organization: { policy: "agent-organization", perMinute: 2000, burst: 2000 },
} as const;

/**
 * Spends one write of the link and of its organization, both or neither, before the work. A
 * person's own 120 a minute stay theirs. Refused: 429, `Retry-After`, and one sentence an agent
 * reads without spending tokens on it.
 */
export async function spendAgentBudget(linkId: string, organizationId: string): Promise<void> {
  const result = await spendBuckets([
    { key: `agent-link:${linkId}`, ...AGENT_BUDGET.link },
    { key: `agent-organization:${organizationId}`, ...AGENT_BUDGET.organization },
  ]);
  if (result.allowed) return;
  const seconds = result.throttled.retryAfterSeconds;
  const whose =
    result.throttled.policy === AGENT_BUDGET.link.policy
      ? "This agent link's"
      : "Your organization's agents'";
  throw rateLimited(
    `${whose} write budget is spent: retry in ${seconds} second${seconds === 1 ? "" : "s"}.`,
    result.throttled,
  );
}
