import type { StaleKeys, StaleShare } from "../../hooks/stale-share";
import { proposalsKeys } from "./keys";

const proposals: StaleKeys = (organizationId, board) => [
  proposalsKeys.scope(organizationId, board?.id),
];

export const proposalsStale = {
  proposal: proposals,
  // A screen written since, archived or back: what its proposals show and have lost changes with it.
  screen: proposals,
} satisfies StaleShare;
