import { moduleRoutes } from "../routing";
import { listEntries } from "./service";

const { router, mount } = moduleRoutes("audit");

mount("GET /api/v1/audit", {
  summary: "List the organization's audit entries",
  description:
    "Newest first, then in the order written, scoped to the active organization, a page at a time: pass the `nextCursor` a page answered as `cursor` for the next. Owners and admins only (`ORGANIZATION_PERMISSIONS.readAuditLog`). Filter by `action` or by `actorId`; a cursor is refused with other filters (400 INVALID_CURSOR).",
  errors: ["VALIDATION_ERROR", "INVALID_CURSOR"],
  handler: async ({ caller, input: { query } }) => {
    const { items: entries, nextCursor } = await listEntries(caller.grant, query);
    return { data: entries, page: { nextCursor, limit: query.limit } };
  },
});

export { router as auditRoutes };
