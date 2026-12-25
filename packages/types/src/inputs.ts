import { z } from "zod";
import { PAGE_LIMIT } from "./api";
import { LIMITS } from "./limits";

/**
 * The Zod primitives requests share. A module's own input schemas live in its
 * `modules/<m>/inputs.ts`, named by its `API_ROUTES` entries, which the API validates with
 * and a client's `call()` is typed by.
 */

export const idParamSchema = z.object({
  id: z.uuid(),
});

/** A SHA-256 as the API answers it: a file as it was read, a state as it was looked at. */
export const sha256Schema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, "A SHA-256, in lowercase hexadecimal");

/** `cursor` is absent for the first page. */
export const cursorPageSchema = z.object({
  cursor: z.string().min(1).max(LIMITS.cursor).optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_LIMIT.max).default(PAGE_LIMIT.default),
});

/**
 * Query-string booleans. Never `z.coerce.boolean()`: it turns `"false"` into
 * `true` because the string is non-empty.
 */
export const booleanQuerySchema = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

// `.pipe()`, not `z.email().trim()`: in Zod 4.5 the trim would run after the
// format check, so a padded address would fail.
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email());
