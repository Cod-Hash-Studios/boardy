import { agentLinksHook } from "../comments";
import { projectAgentsHook } from "../projects";
import { AGENT_DOOR } from "../routing";
import { linkNames, liveLinkIdsOf, ownLiveLink } from "./queries";
import { agentDoor, projectAgents } from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`), after the refusing door it replaces. */
export function fillAgentsHooks(): void {
  AGENT_DOOR.set(agentDoor);
  // A thread is handed to a person's own link, and names the link that holds or wrote it.
  agentLinksHook.set({ own: ownLiveLink, names: linkNames, heldBy: liveLinkIdsOf });
  projectAgentsHook.set(projectAgents);
}
