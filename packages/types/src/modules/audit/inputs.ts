import { z } from "zod";
import { AUDIT_ACTIONS } from "../../audit";
import { cursorPageSchema } from "../../inputs";

export const listAuditQuerySchema = cursorPageSchema.extend({
  action: z.enum(AUDIT_ACTIONS).optional(),
  // Lowercased as Postgres writes a uuid, so a cursor's filters have one form.
  actorId: z
    .uuid()
    .transform((id) => id.toLowerCase())
    .optional(),
});

export type ListAuditQuery = z.infer<typeof listAuditQuerySchema>;
