import type { StaleShare } from "../../hooks/stale-share";
import { projectKeys } from "../projects/keys";
import { agentKeys } from "./keys";

export const agentsStale = {
  // A link made, changed or withdrawn changes the agents its projects count.
  agent_link: (organizationId) => [
    agentKeys.scope(organizationId),
    projectKeys.scope(organizationId),
  ],
} satisfies StaleShare;
