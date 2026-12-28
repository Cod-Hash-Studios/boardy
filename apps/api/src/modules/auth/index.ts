/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */
export { accountErasedHook } from "./account-erased";
export {
  AGENT_BUDGET,
  type AgentDoor,
  type AgentIdentity,
  type AgentLinkHeld,
  type AgentRefusal,
  refusingDoor,
  requireCapability,
  spendAgentBudget,
} from "./agent";
export { analyticsErasureJob } from "./analytics-erasure";
export { settleBackgroundTasks } from "./background";
export {
  agentStandingOf,
  type Caller,
  callerIn,
  callerOfLink,
  callerOfPerson,
  reachOf,
  reachOfPerson,
  requireCaller,
  requirePermission,
  requireSession,
  requireUser,
  type Standing,
  standingOf,
} from "./context";
export type { Auth } from "./instance";
export { invitationAcceptedHook } from "./invitation-accepted";
export { auth, authFor, platformAdmin } from "./middleware";
export { exportPerson } from "./person-export";
export { type PlatformEvent, recordPlatformEvent } from "./platform-events";
export { boundedImage, boundedName } from "./profile-bounds";
export {
  finishOnboardingRow,
  onboardingStateOf,
  setSessionOrganization,
  /** @public whether the app is where a person works, for the addresses the connector gives. */
  usedDesktopSince,
} from "./queries";
export { ensureReviewAccount } from "./review-account-setup";
export { limitInvitations } from "./throttles";
