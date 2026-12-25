import type { StaleShare } from "../../hooks/stale-share";
import { aiKeys } from "./keys";

export const aiStale = {
  ai_proposal: (organizationId) => [aiKeys.scope(organizationId)],
} satisfies StaleShare;
