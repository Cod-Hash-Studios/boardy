import { type AiTaskName, registry } from "@app/types";
import type { AiCapability, AiVendor } from "@app/types/modules/ai/enums";

/**
 * One versioned line per AI task, so a change of vendor, model or host is a reviewed diff. Each
 * action records the version, so past lines live in git, not here.
 *
 * Nothing is masked before it leaves. Each endpoint's comment says what its terms need before a
 * line may set `acceptsPersonalData`.
 */

export type AiEndpoint = { vendor: Exclude<AiVendor, "dev">; baseUrl: string } | { vendor: "dev" };

/** Keyed in `AI_API_KEYS` by name. Each host of the OpenAI protocol is its own entry. */
export const AI_ENDPOINTS = {
  /**
   * OpenAI's European data residency. Personal data only once zero data retention is agreed with
   * OpenAI, since by default it keeps requests 30 days for abuse monitoring.
   */
  "openai-eu": {
    vendor: "openai-compatible",
    baseUrl: "https://eu.api.openai.com/v1",
  },
  /**
   * AssemblyAI keeps a transcript 30 days and the audio up to 72 hours, unless the account's time
   * to live says less. Personal data only once that is set to its least (one hour) and training on
   * audio is off. The adapter deletes each transcript once read.
   */
  "assemblyai-eu": {
    vendor: "assemblyai",
    baseUrl: "https://api.eu.assemblyai.com",
  },
  /** Refused in production. */
  dev: { vendor: "dev" },
} as const satisfies Record<string, AiEndpoint>;

export type AiEndpointName = keyof typeof AI_ENDPOINTS;

/** Answers a task whose own endpoint has no key, outside production. */
export const DEV_ENDPOINT: AiEndpointName = "dev";

export function hostOf(endpoint: AiEndpoint): string {
  return endpoint.vendor === "dev" ? "in-process" : new URL(endpoint.baseUrl).host;
}

export interface AiPolicyLine {
  capability: AiCapability;
  endpoint: AiEndpointName;
  /** A dated model, never an alias a vendor moves. */
  model: string;
  settings: { temperature: number | null };
  limits: {
    /** Instructions and material, in bytes. A larger request is refused `too_large`. */
    maxInputBytes: number;
    /** In the capability's unit. For a transcription, the longest audio, in seconds. */
    maxOutput: number;
    answerBytes: number;
    deadlineMs: number;
    /** From start to end, past which it fails `timeout`. Required of a transcription's line. */
    runDeadlineMs?: number;
  };
  /** Set only where the endpoint's terms allow it. Otherwise personal data is refused `personal_data`. */
  acceptsPersonalData: boolean;
  /** Production refuses to boot without the key. Unset, it boots and every call fails `unavailable`. */
  required?: true;
}

export interface AiPolicy {
  /** Raise it with any change of a line. */
  version: number;
  currency: string;
  /** The default. An `ai_budgets` row overrides it. */
  monthlyBudgetMicros: number;
  /** A task with no line does not compile. */
  tasks: Record<AiTaskName, AiPolicyLine>;
}

/** With no AI task, `policy.tasks[name]` types as `never`. This keeps a lookup by stored name typed. */
export function policyLines(policy: AiPolicy): Readonly<Record<string, AiPolicyLine>> {
  return policy.tasks;
}

/** Each module's lines come from its `ai-policy.ts`. A change there raises the version here. */
export const AI_POLICY = {
  version: 4,
  currency: "USD",
  // A placeholder until a product prices its plans.
  monthlyBudgetMicros: 20_000_000,
  tasks: registry("AI_POLICY", {}),
} as const satisfies AiPolicy;
