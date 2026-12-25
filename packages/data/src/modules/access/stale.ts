import type { StaleShare } from "../../hooks/stale-share";
import { projectKeys } from "../projects/keys";
import { accessKeys } from "./keys";

export const accessStale = {
  // A share given or withdrawn changes the people and the agents its project counts.
  share: (organizationId) => [
    accessKeys.shares(organizationId),
    accessKeys.landing(),
    projectKeys.scope(organizationId),
  ],
} satisfies StaleShare;
