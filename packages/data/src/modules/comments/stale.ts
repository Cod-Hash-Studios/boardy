import type { StaleShare } from "../../hooks/stale-share";
import { commentsKeys } from "./keys";

export const commentsStale = {
  thread: (organizationId, board) => [commentsKeys.scope(organizationId, board?.id)],
} satisfies StaleShare;
