import { defineHook } from "../../common/hooks";
import type { Executor, Grant } from "../../db/tenant";

/**
 * What a thread reads of the agent links, which `agents`, below this module, fills: a thread is
 * handed to one of the person's own (CMT-04), and names the link it is handed to and the one that
 * wrote a remark.
 */
export interface AgentLinksOfThreads {
  /** A live link of this person, by its id; `null` for another's, a withdrawn one or none. */
  own(
    grant: Grant,
    personId: string,
    linkId: string,
    tx?: Executor,
  ): Promise<{ id: string; name: string } | null>;
  /** The links named, withdrawn ones included, each by its id: a remark keeps its writer's name. */
  names(grant: Grant, linkIds: readonly string[], tx?: Executor): Promise<Map<string, string>>;
  /** The live links a person holds. */
  heldBy(grant: Grant, personId: string, tx?: Executor): Promise<string[]>;
}

export const agentLinksHook = defineHook<AgentLinksOfThreads>("comments.agentLinks");
