import type { StaleShare } from "../../hooks/stale-share";
import { projectKeys } from "../projects/keys";
import { organizationsKeys } from "./keys";

export const organizationsStale = {
  // Every project counts the members, and their agents.
  member: (organizationId) => [
    organizationsKeys.active(organizationId),
    projectKeys.scope(organizationId),
  ],
  organization: (organizationId) => [
    organizationsKeys.active(organizationId),
    organizationsKeys.settings(organizationId),
    organizationsKeys.list(),
  ],
} satisfies StaleShare;
