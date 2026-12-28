import { registry } from "@app/types";
import { unfilledHooks } from "./common/hooks";
import { fillConnectorHooks } from "./mcp/hooks";
import { openWaitingShares, targetsHook } from "./modules/access";
import { fillAgentsHooks } from "./modules/agents/hooks";
import { type AiRunSettler, type AiRunTaskName, aiRunSettlers, checkAiPolicy } from "./modules/ai";
import { archivableHook, archiveSubscribersHook } from "./modules/archives";
import { accountErasedHook, invitationAcceptedHook, refusingDoor } from "./modules/auth";
import { fillBoardsHooks } from "./modules/boards/hooks";
import { broadcastSegmentsHook } from "./modules/broadcasts";
import { fillBroadcastsHooks } from "./modules/broadcasts/hooks";
import { fillHostedHooks } from "./modules/hosted/hooks";
import { fillLiveHooks } from "./modules/live/hooks";
import { checkPush } from "./modules/notifications";
import { fillProjectsHooks } from "./modules/projects/hooks";
import { fillProposalsHooks } from "./modules/proposals/hooks";
import { everyReader, realtimeAudienceHook } from "./modules/realtime";
import { AGENT_DOOR } from "./modules/routing";
import { checkScreens } from "./modules/screens";
import { fillScreensHooks } from "./modules/screens/hooks";
import {
  activatedNobody,
  activatedSinceHook,
  checkStats,
  onboardingStepsHook,
  revenueSourcesHook,
} from "./modules/stats";
import { checkStorage } from "./modules/storage";
import { fillVersionsHooks } from "./modules/versions/hooks";

/**
 * Fills every module's hooks, the one place that does. The API and the
 * worker both call it first, so a hook wired here reaches both. A template
 * module reacting to a product module declares the hook, and it is filled here:
 *
 *     accountDeletionHook.set(cancelSubscriptionsOf);
 *
 * Its boot checks stop both processes at boot, not at the first call.
 * Idempotent, since the tests build the app more than once.
 */
export function registerModuleHooks(): void {
  checkAiPolicy();
  checkStorage();
  checkPush();
  checkScreens();
  // Each long run's settler, by task: one line per module, from its `hooks.ts`.
  aiRunSettlers.set(registry("AI_RUN_SETTLERS", {}) satisfies Record<AiRunTaskName, AiRunSettler>);
  // The product's statistics: activation, onboarding steps, revenue sources.
  // The product replaces the stub, which the facts refuse once it ships.
  activatedSinceHook.set(activatedNobody);
  onboardingStepsHook.set([]);
  revenueSourcesHook.set([]);
  // The product's broadcast segments, none in the template.
  broadcastSegmentsHook.set([]);
  // What a share may open: `projects` and `boards` each fill their half from their own `hooks.ts`.
  targetsHook.set({
    project: async () => null,
    board: async () => null,
    holders: { project: async () => null, board: async () => null },
    names: { project: async () => new Map(), board: async () => new Map() },
    byPublicLink: async () => null,
  });
  invitationAcceptedHook.set(openWaitingShares);
  // What is kept of a person elsewhere: `hosted` erases the folder of their agent.
  accountErasedHook.set(async () => {});
  // What the archives hold: `projects`, `boards` and `screens` own the kinds and their followers,
  // each from its own `hooks.ts` below.
  archivableHook.set({});
  archiveSubscribersHook.set([]);
  // The agent door: every bearer refused until `agents` fills it.
  AGENT_DOOR.set(refusingDoor);
  // Who hears a change past their role: `live` narrows a guest's to what is shared with them.
  realtimeAudienceHook.set(everyReader);
  // One line per module, from its `hooks.ts`, after the product's lines, which they may override.
  fillBroadcastsHooks();
  fillProjectsHooks();
  fillBoardsHooks();
  fillScreensHooks();
  fillVersionsHooks();
  fillLiveHooks();
  fillAgentsHooks();
  fillProposalsHooks();
  fillHostedHooks();
  fillConnectorHooks();
  const missing = unfilledHooks();
  if (missing.length > 0) {
    throw new Error(
      `registerModuleHooks() left ${missing.length} hook(s) unfilled: ${missing.join(", ")}. Fill each in src/hooks.ts.`,
    );
  }
  // After filling, since it reads the revenue sources.
  checkStats();
}
