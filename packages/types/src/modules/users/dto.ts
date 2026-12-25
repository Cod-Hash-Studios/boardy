import { z } from "zod";
import { LOCALES } from "../../platform";
import { USER_ROLES } from "../auth/enums";

export const userProfileSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    image: z.string().nullable(),
    emailVerified: z.boolean(),
    /** Platform role. `admin` unlocks the operator area. */
    role: z.enum(USER_ROLES),
    locale: z.enum(LOCALES),
    /** `null` until one is chosen. */
    activeOrganizationId: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
    revision: z.int().positive(),
  })
  .meta({ id: "UserProfileDTO" });
export type UserProfileDTO = z.infer<typeof userProfileSchema>;
