import { z } from "zod";

/** Members and invitations are Better Auth's to read. */
export const organizationSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    /** Its logo as a `data:` address the page draws as it is, or `null` for its initials. */
    logo: z.string().nullable(),
    revision: z.int().positive(),
  })
  .meta({ id: "OrganizationDTO" });
export type OrganizationDTO = z.infer<typeof organizationSchema>;
