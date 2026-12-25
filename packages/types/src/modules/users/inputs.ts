import { z } from "zod";
import { LIMITS } from "../../limits";

/** The same bounds as a sign-up's name. */
export const renameAccountSchema = z.object({
  name: z.string().trim().min(LIMITS.personNameMin).max(LIMITS.personName),
});
