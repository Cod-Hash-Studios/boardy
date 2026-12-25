// The AI module's closed sets. The ledger's pg enums are made from them.

/** A new capability is added together with its adapter. */
export const AI_CAPABILITIES = ["text", "structured", "choice", "transcription"] as const;
export type AiCapability = (typeof AI_CAPABILITIES)[number];

export const AI_UNITS = ["tokens", "audio_seconds"] as const;
export type AiUnit = (typeof AI_UNITS)[number];

/** The ledger records usage and the prices are written in this unit. */
export const CAPABILITY_UNIT = {
  text: "tokens",
  structured: "tokens",
  choice: "tokens",
  transcription: "audio_seconds",
} as const satisfies Record<AiCapability, AiUnit>;

/** `declined` is the model's choice; `refused` is the gate's, before any vendor call. */
export const AI_OUTCOMES = ["answered", "declined", "refused", "failed"] as const;

export const AI_REFUSALS = ["personal_data", "too_large", "over_budget"] as const;
export type AiRefusal = (typeof AI_REFUSALS)[number];

/** `malformed` is a body that is not JSON; `off_schema` is JSON the task's schema refuses. */
export const AI_FAILURES = [
  "timeout",
  "throttled",
  "refused",
  "unavailable",
  "oversized",
  "malformed",
  "off_schema",
  "failed",
] as const;
export type AiFailure = (typeof AI_FAILURES)[number];

/** One per vendor protocol. `dev` answers in process at no cost and is refused in production. */
export const AI_VENDORS = ["openai-compatible", "assemblyai", "dev"] as const;
export type AiVendor = (typeof AI_VENDORS)[number];

/** A run's job id is stored before it enters `running`. */
export const AI_RUN_STATUS = ["submitting", "running", "settled"] as const;

/**
 * AI output that would write product data lands as a proposal, never as the write.
 * Only a `proposed` one can be decided by a person.
 */
export const AI_PROPOSAL_STATUS = [
  "requested",
  "proposed",
  "declined",
  "refused",
  "failed",
  "accepted",
  "edited",
  "rejected",
] as const;
export type AiProposalStatus = (typeof AI_PROPOSAL_STATUS)[number];

export const AI_PROPOSAL_FAILURES = [...AI_FAILURES, "subject_gone"] as const;
export type AiProposalFailure = (typeof AI_PROPOSAL_FAILURES)[number];
