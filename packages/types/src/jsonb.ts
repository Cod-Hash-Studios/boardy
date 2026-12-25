import { z } from "zod";
import { aiTextSchema } from "./ai-text";
import { LIMITS } from "./limits";
import { DEFAULT_LOCALE, LOCALES, type Locale } from "./platform";

// The shapes of the `jsonb` columns, shared by the API's writes and the DTOs.

/** Where a proposed value sits in its material. Only text spans are found today. */
export const aiSourceSpanSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("text"),
      material: z.string(),
      start: z.int().nonnegative(),
      end: z.int().nonnegative(),
    }),
    z.object({
      kind: z.literal("page"),
      material: z.string(),
      page: z.int().nonnegative(),
      box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
    }),
    z.object({
      kind: z.literal("audio"),
      material: z.string(),
      startMs: z.int().nonnegative(),
      endMs: z.int().nonnegative(),
    }),
  ])
  .meta({ id: "AiSourceSpan" });
export type AiSourceSpan = z.infer<typeof aiSourceSpanSchema>;

/**
 * `source` is `null` when the model quoted a passage absent from the material.
 * A `sensitive` value is applied only once a person confirms it.
 */
export const aiProposalValueSchema = z
  .object({
    field: z.string(),
    /** Shown only through the web's `AiText`. */
    value: z.union([aiTextSchema, z.array(aiTextSchema)]),
    source: aiSourceSpanSchema.nullable(),
    sensitive: z.boolean(),
  })
  .meta({ id: "AiProposalValue" });
export type AiProposalValue = z.infer<typeof aiProposalValueSchema>;

/** Parsed again by the type's spec whenever the row is read or sent. */
export type NotificationParamsJson = Record<string, string | number>;

export const broadcastWordsSchema = z.object({
  title: z.string().trim().min(1).max(LIMITS.broadcastTitle),
  body: z.string().trim().min(1).max(LIMITS.broadcastBody),
});
export type BroadcastWords = z.infer<typeof broadcastWordsSchema>;

/** The default locale is required; a missing locale reads the default's words. */
export const broadcastCopySchema = z
  .partialRecord(z.enum(LOCALES), broadcastWordsSchema)
  .refine((copy) => copy[DEFAULT_LOCALE] !== undefined, {
    message: `The default locale's words (${DEFAULT_LOCALE}) are required`,
    path: [DEFAULT_LOCALE],
  });
export type BroadcastCopy = Partial<Record<Locale, BroadcastWords>>;
