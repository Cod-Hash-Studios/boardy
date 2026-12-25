import type { AiTaskName } from "@app/types";
import { SECOND } from "@app/utils/time";
import type { ProposalSubjectType } from "../../src/db/tables";
import type { DoorDeps } from "../../src/modules/ai";
import { AI_ADAPTERS } from "../../src/modules/ai/adapters";
import {
  AI_ENDPOINTS,
  AI_POLICY,
  type AiPolicy,
  type AiPolicyLine,
} from "../../src/modules/ai/policy";
import type { AiPrice } from "../../src/modules/ai/prices";
import type { StandIn } from "./ai-stand-in";

/** A task no release names, so the AI tests survive removing the example module. They pass `probePolicy()`. */
export const PROBE_TASK = "probe.extract" as AiTaskName;

/** A structured line on OpenAI's EU endpoint at its priced model. */
export const PROBE_LINE: AiPolicyLine = {
  capability: "structured",
  endpoint: "openai-eu",
  model: "gpt-4.1-mini-2025-04-14",
  settings: { temperature: 0 },
  limits: {
    maxInputBytes: 32 * 1024,
    maxOutput: 1_000,
    answerBytes: 64 * 1024,
    deadlineMs: 10 * SECOND,
  },
  acceptsPersonalData: true,
};

export function probePolicy(
  line: AiPolicyLine = PROBE_LINE,
  monthlyBudgetMicros: number = AI_POLICY.monthlyBudgetMicros,
): AiPolicy {
  return {
    ...AI_POLICY,
    monthlyBudgetMicros,
    tasks: { [PROBE_TASK]: line },
  } as unknown as AiPolicy;
}

/**
 * A subject type no table holds. A proposal names its subject by type and id
 * only, so the proposals door is tested without any module's row.
 */
export const PROBE_SUBJECT = "probe" as ProposalSubjectType;

export function onStandIn(standIn: StandIn, line: AiPolicyLine = PROBE_LINE): AiPolicyLine {
  return { ...line, endpoint: "stand-in", model: standIn.models[0] } as unknown as AiPolicyLine;
}

/** $1 per million tokens read and $2 per million written. */
export function standInPrices(standIn: StandIn): AiPrice[] {
  return [
    {
      endpoint: "stand-in",
      model: standIn.models[0] as string,
      unit: "tokens",
      inMicrosPerMillion: 1_000_000,
      outMicrosPerMillion: 2_000_000,
      currency: "USD",
      version: "stand-in/1",
    },
  ] as unknown as AiPrice[];
}

/** The door's deps on `policy`, with the stand-in's endpoint added to the template's. */
export function standInDeps(
  standIn: StandIn,
  policy: AiPolicy,
  deps: Partial<DoorDeps> = {},
): DoorDeps {
  return {
    policy,
    endpoints: {
      ...AI_ENDPOINTS,
      "stand-in": { vendor: "openai-compatible", baseUrl: standIn.url },
    },
    prices: standInPrices(standIn),
    adapters: AI_ADAPTERS,
    keys: { "stand-in": standIn.key },
    production: false,
    ...deps,
  } as DoorDeps;
}
