import { z } from "zod";
import { LIMITS } from "../../limits";

/**
 * An organization's logo in base64, since the API reads JSON alone: a PNG, a JPEG or a WebP, its type
 * read from its bytes, small enough to be kept with the organization's row.
 */
export const organizationLogoSchema = z.object({
  mediaType: z.string().min(1).max(100),
  data: z.base64().min(1),
});
export type OrganizationLogoInput = z.infer<typeof organizationLogoSchema>;

export const renameOrganizationSchema = z.object({
  name: z.string().trim().min(LIMITS.organizationNameMin).max(LIMITS.organizationName),
});
