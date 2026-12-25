import { z } from "zod";
import { emailSchema } from "../../inputs";
import { LIMITS } from "../../limits";
import { SHARE_ACCESS, TARGET_KINDS } from "./enums";

export const createShareSchema = z.object({
  target: z.object({ kind: z.enum(TARGET_KINDS), id: z.uuid() }),
  email: emailSchema,
  access: z.enum(SHARE_ACCESS),
});
export type CreateShareInput = z.infer<typeof createShareSchema>;

export const updateShareSchema = z.object({ access: z.enum(SHARE_ACCESS) });
export type UpdateShareInput = z.infer<typeof updateShareSchema>;

/** The link followed, its invitation's id the link's own secret (AUTH-09). */
export const invitationAddressQuerySchema = z.object({ invitation: z.uuid() });

/** The link followed, so the page names what it pointed to (ONB-03, ONB-06). */
export const onboardingQuerySchema = z.object({ invitation: z.uuid().optional() });

export const finishOnboardingSchema = z.object({
  name: z.string().trim().min(LIMITS.personNameMin).max(LIMITS.personName),
  /** The maker's form only (ONB-01). */
  organizationName: z
    .string()
    .trim()
    .min(LIMITS.organizationNameMin)
    .max(LIMITS.organizationName)
    .optional(),
  /** The link followed, so the page opens what it pointed to (ONB-03, ONB-06). */
  invitationId: z.uuid().optional(),
});
export type FinishOnboardingInput = z.infer<typeof finishOnboardingSchema>;

/**
 * SHR-10: who reads a board by its public link asks to change it, signed in; the link's token says
 * which board, as it does for the page itself (BRD-41).
 */
export const editRequestSchema = z.object({ token: z.string().min(16).max(128) });
export type EditRequestInput = z.infer<typeof editRequestSchema>;
