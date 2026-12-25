import type { StaleShare } from "../../hooks/stale-share";
import { archivesKeys } from "./keys";

export const archivesStale = {
  archive_entry: (organizationId) => [archivesKeys.scope(organizationId)],
} satisfies StaleShare;
