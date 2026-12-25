import type { StaleShare } from "../../hooks/stale-share";
import { projectKeys } from "./keys";

export const projectsStale = {
  project: (organizationId) => [projectKeys.scope(organizationId)],
} satisfies StaleShare;
