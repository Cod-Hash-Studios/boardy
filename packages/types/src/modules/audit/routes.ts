import { inOrganization, pages, type Routes } from "../../route-entries";
import { auditEntrySchema } from "./dto";
import { listAuditQuerySchema } from "./inputs";

export const AUDIT_ROUTES = {
  "GET /api/v1/audit": inOrganization(pages(auditEntrySchema), {
    input: { query: listAuditQuerySchema },
    act: "readAuditLog",
  }),
} as const satisfies Routes;
