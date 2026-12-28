import { z } from "zod";
import { START_STEPS } from "./enums";
import { START_LIMITS } from "./limits";

/** One word of our library's, a picture's or what is kept of it. */
const libraryId = z
  .string()
  .regex(/^[a-z0-9-]+$/)
  .max(START_LIMITS.libraryId);

/** Read by the person's own agent alone, never by our servers (STA-06). */
const pastedLink = z
  .string()
  .max(START_LIMITS.link)
  .refine((value) => URL.parse(value)?.protocol === "https:", { message: "Not an https address" });

/**
 * What a person picked. `id` is the reference's own, made by the page, and its picture's on the
 * board (STA-09): placed again after a lost answer, it is the same picture.
 */
export const startReferenceSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("library"),
      id: z.uuid(),
      picture: libraryId,
      keep: z.array(libraryId).min(1).max(START_LIMITS.keep),
    }),
    z.object({ kind: z.literal("link"), id: z.uuid(), url: pastedLink }),
    /** Dropped by the person: its file is the board's, where it is placed as it is sent (STA-07). */
    z.object({
      kind: z.literal("image"),
      id: z.uuid(),
      name: z.string().max(START_LIMITS.fileName),
    }),
  ])
  .meta({ id: "StartReference" });
export type StartReference = z.infer<typeof startReferenceSchema>;

export const startReferencesSchema = z.array(startReferenceSchema).max(START_LIMITS.references);

/** A start that goes on. */
export const startSchema = z
  .object({
    step: z.enum(START_STEPS),
    words: z.string(),
    references: startReferencesSchema,
    organizationId: z.uuid(),
    board: z.object({ id: z.uuid(), name: z.string() }),
  })
  .meta({ id: "StartDTO" });
export type StartDTO = z.infer<typeof startSchema>;

/** `null` for who has none that goes on: never made, ended, or its board archived. */
export const currentStartSchema = z
  .object({ start: startSchema.nullable() })
  .meta({ id: "CurrentStartDTO" });
export type CurrentStartDTO = z.infer<typeof currentStartSchema>;
