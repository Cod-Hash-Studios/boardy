import { z } from "zod";
import { AI_TASKS } from "../../ai-tasks";
import { openEnum } from "../../open-enum";
import type { OrganizationAct } from "../../permissions";

// A proposal's entry targets the row it would write, so this module declares no target type.

export const AI_AUDIT_METADATA = {
  "ai_proposal.requested": z.object({ task: openEnum(AI_TASKS) }),
  "ai_proposal.accepted": z.object({ task: openEnum(AI_TASKS), promptVersion: z.number() }),
  "ai_proposal.edited": z.object({ task: openEnum(AI_TASKS), promptVersion: z.number() }),
  "ai_proposal.rejected": z.object({ task: openEnum(AI_TASKS), promptVersion: z.number() }),
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/** Any member hears of proposal changes. */
export const AI_AUDIT_READERS = {
  ai_proposal: null,
} as const satisfies Record<string, OrganizationAct | null>;
