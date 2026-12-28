import { z } from "zod";
import { booleanQuerySchema } from "../../inputs";
import { LIBRARY_DEVICES, LIBRARY_KINDS, LIBRARY_TYPES } from "./enums";
import { LIBRARY_LIMITS } from "./limits";

export const libraryIdSchema = z
  .string()
  .regex(/^[a-z0-9-]+$/)
  .max(LIBRARY_LIMITS.id);

export const libraryKindSchema = z.enum(LIBRARY_KINDS);
export const libraryTypeSchema = z.enum(LIBRARY_TYPES);
export const libraryDeviceSchema = z.enum(LIBRARY_DEVICES);
export const libraryWordsSchema = z.string().trim().max(LIBRARY_LIMITS.words);
/** "#ff7a45", its "#" optional, as an address writes one. */
export const libraryColourSchema = z.string().regex(/^#?[0-9a-fA-F]{6}$/, 'a colour is "#rrggbb"');

export const searchLibrarySchema = z.object({
  /** What the person wants to make, in their own words, English or French. */
  words: libraryWordsSchema.optional(),
  kind: libraryKindSchema.optional(),
  type: libraryTypeSchema.optional(),
  device: libraryDeviceSchema.optional(),
  colour: libraryColourSchema.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LIBRARY_LIMITS.answered)
    .default(LIBRARY_LIMITS.answeredByDefault),
  /** Each one's small picture in the answer, for a caller that loads no address. */
  embed: booleanQuerySchema.optional(),
});
export type SearchLibraryInput = z.infer<typeof searchLibrarySchema>;

export const libraryParamSchema = z.object({ id: libraryIdSchema });
/** `embed`: its large picture in the answer. */
export const libraryQuerySchema = z.object({ embed: booleanQuerySchema.optional() });
