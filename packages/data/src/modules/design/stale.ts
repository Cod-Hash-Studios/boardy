import type { StaleKeys, StaleShare } from "../../hooks/stale-share";
import { designKeys } from "./keys";

/** What the files hold, and the sheet: the components, the screens that show them, the survey. */
const design: StaleKeys = (organizationId, board) => [designKeys.scope(organizationId, board?.id)];

export const designStale = {
  part: (organizationId, board) => [
    ...design(organizationId, board),
    designKeys.libraries(organizationId),
  ],
  screen: design,
  variables: design,
} satisfies StaleShare;
