import { moduleRoutes } from "../routing";
import { listArchives, purgeArchived, restoreArchived } from "./service";

/** HTTP only: each operation calls one use case in `./service.ts`. */
const { router, mount } = moduleRoutes("archives");

mount("GET /api/v1/archives", {
  summary: "What waits in the archives",
  description:
    "Every project, board, page, zone, section or screen deleted in the organization these 30 days, newest first, a page at a time.",
  errors: ["VALIDATION_ERROR", "INVALID_CURSOR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN"],
  handler: async ({ caller, input: { query } }) => {
    const { items, nextCursor } = await listArchives(caller, query);
    return { data: items, page: { nextCursor, limit: query.limit } };
  },
});

mount("POST /api/v1/archives/{id}/restore", {
  summary: "Restore what was deleted",
  description:
    "Back where it was, with what it held. Refused while what held it waits in the archives too: restore that first; while its project or its board holds as many boards or pages as it may; and answered as none once its row went another way.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "ARCHIVE_ENTRY_NOT_FOUND",
    "ARCHIVE_PARENT_ARCHIVED",
    "BOARD_LIMIT_REACHED",
    "PAGE_LIMIT_REACHED",
    // What a restore brings back counts in the bounds again; a screen comes back to its path.
    "ORGANIZATION_BOUNDS_REACHED",
    "SCREEN_PATH_TAKEN",
  ],
  handler: ({ caller, input: { param } }) => restoreArchived(caller, param.id),
});

mount("DELETE /api/v1/archives/{id}", {
  summary: "Delete for good",
  description:
    "An owner's or an admin's, never an agent's: erased at once, and from every version of its board too. Cannot be undone.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "ARCHIVE_ENTRY_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => purgeArchived(caller, param.id),
});

export { router as archivesRoutes };
