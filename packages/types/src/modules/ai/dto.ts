import { z } from "zod";
import { aiTextSchema } from "../../ai-text";
import { aiProposalValueSchema } from "../../jsonb";
import { AI_FAILURES, AI_PROPOSAL_STATUS, AI_REFUSALS } from "./enums";

/** The shared review shows it; the module that owns the row applies it. */
export const aiProposalSchema = z
  .object({
    id: z.uuid(),
    /** A plain string, since a task a release removes stays in the history. */
    task: z.string(),
    /** One of `AUDIT_TARGET_TYPES`. */
    subjectType: z.string(),
    subjectId: z.uuid(),
    status: z.enum(AI_PROPOSAL_STATUS),
    /** `null` until the job ran. */
    promptVersion: z.int().positive().nullable(),
    /** An acceptance against a newer revision is refused as stale. */
    subjectRevision: z.int().positive().nullable(),
    /** In the task's order. */
    values: z.array(aiProposalValueSchema),
    reason: z.string().nullable(),
    appliedFields: z.array(z.string()),
    requestedBy: z.uuid().nullable(),
    decidedBy: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "AiProposalDTO" });
export type AiProposalDTO = z.infer<typeof aiProposalSchema>;

/** The main quality measure: the share of decided proposals accepted as proposed. */
export const aiAcceptanceSchema = z
  .object({
    tasks: z.array(
      z.object({
        task: z.string(),
        promptVersion: z.int().positive(),
        /** Not decided yet. */
        open: z.int().nonnegative(),
        accepted: z.int().nonnegative(),
        edited: z.int().nonnegative(),
        rejected: z.int().nonnegative(),
        acceptanceRate: z.number().min(0).max(1).nullable(),
      }),
    ),
  })
  .meta({ id: "AiAcceptanceDTO" });
export type AiAcceptanceDTO = z.infer<typeof aiAcceptanceSchema>;

/** A draft is shown, never written. Parts sent before a failure are kept. */
export const aiDraftEventSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("part"), text: aiTextSchema }),
    z.object({ type: z.literal("done") }),
    z.object({ type: z.literal("refused"), refusal: z.enum(AI_REFUSALS) }),
    z.object({ type: z.literal("failed"), failure: z.enum(AI_FAILURES) }),
  ])
  .meta({ id: "AiDraftEvent" });
/** @public What a drafting stream yields (the example's draft). */
export type AiDraftEvent = z.infer<typeof aiDraftEventSchema>;
