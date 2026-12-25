import { z } from "zod";
import { sha256Schema } from "../../inputs";
import { hexColorSchema, logoImageSchema } from "./dto";
import { PROJECT_LIMITS } from "./limits";

const projectNameSchema = z.string().trim().min(PROJECT_LIMITS.nameMin).max(PROJECT_LIMITS.name);

/**
 * A logo as it is written: its colour, and, when the image changes, the image itself, `null` to
 * take it away, or the `site` whose own icon becomes it (the API reads it from the public web). An
 * image and a site together are refused: one logo comes from one place.
 */
export const projectLogoInputSchema = z
  .object({
    color: hexColorSchema,
    image: logoImageSchema.nullable().optional(),
    site: z.string().trim().min(1).max(PROJECT_LIMITS.site).optional(),
  })
  .refine((logo) => logo.site === undefined || logo.image === undefined || logo.image === null, {
    message: "Send an image or a site, not both",
    path: ["site"],
  });
export type ProjectLogoInput = z.infer<typeof projectLogoInputSchema>;

export const createProjectSchema = z.object({
  name: projectNameSchema,
  logo: projectLogoInputSchema,
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({ name: projectNameSchema.optional(), logo: projectLogoInputSchema.optional() })
  .refine((input) => input.name !== undefined || input.logo !== undefined, {
    message: "Change the name or the logo",
  });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

/** The rules written whole, empty to take them away; `base`, their SHA-256 as they were read, `null` for none. */
export const putProjectRulesSchema = z.object({
  text: z
    .string()
    .refine((text) => new TextEncoder().encode(text).byteLength <= PROJECT_LIMITS.rulesBytes, {
      message: `Rules hold ${PROJECT_LIMITS.rulesBytes} bytes at most: keep what every screen must follow`,
    }),
  base: sha256Schema.nullish(),
});
export type PutProjectRulesInput = z.infer<typeof putProjectRulesSchema>;
