import { z } from "zod";
import { LIMITS } from "../../limits";
import { startReferencesSchema } from "./dto";
import { START_STEPS } from "./enums";
import { START_LIMITS } from "./limits";

export const startWordsSchema = z
  .string()
  .trim()
  .min(START_LIMITS.wordsMin)
  .max(START_LIMITS.words);

export const beginStartSchema = z.object({
  words: startWordsSchema,
  name: z.string().trim().min(LIMITS.personNameMin).max(LIMITS.personName),
});
export type BeginStartInput = z.infer<typeof beginStartSchema>;

/** STA-25: who has an organization already says it again, for something else. */
export const againStartSchema = z.object({ words: startWordsSchema });
export type AgainStartInput = z.infer<typeof againStartSchema>;

export const updateStartSchema = z
  .object({
    step: z.enum(START_STEPS).optional(),
    words: startWordsSchema.optional(),
    references: startReferencesSchema.optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: "Change the step, the words or the references",
  });
export type UpdateStartInput = z.infer<typeof updateStartSchema>;
