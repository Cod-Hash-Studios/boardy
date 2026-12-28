import { pathOf } from "@app/types";
import { moduleRoutes } from "../routing";
import { playVersion, screenVersions } from "./played";
import { deliverBoard, getVersion, listVersions, nameVersion, restoreVersion } from "./service";

/** HTTP only: each operation calls one use case in `./service.ts`. */
const { router, mount } = moduleRoutes("versions");

mount("GET /api/v1/boards/{id}/versions", {
  summary: "A board's history",
  description:
    "The states the board went through, the newest first: each agent pass, the state left after half an hour with no change by hand, the named ones, and what each restore replaced. An automatic one is listed 30 days; a named one as long as the board. For who may look at the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => listVersions(caller, param.id),
});

mount("GET /api/v1/versions/{id}", {
  summary: "Look at a version",
  description:
    "A version's tabs and the page asked for, else its first, as it was: its zones, sections and objects, and each screen where it stood. A screen still showing the same file is answered as the board shows it now; one rewritten since (`changed`) or gone from the board (`gone`) has its frame alone. What was deleted for good since is left out.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "VERSION_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) => getVersion(caller, param.id, query.page),
});

mount("GET /api/v1/versions/{id}/play", {
  summary: "Play a version",
  description:
    "A page of a version, the one asked for, else its first, played as it was: each screen served with the file and the parts it had then, at an address of the version's own, with the links and the states its files hold. What no version keeps is as it is now: the project's sheet, its assets, its fonts, and the screen its prototype starts at. A screen has an image only while its file is still the same. What was deleted for good since is left out.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "VERSION_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) => playVersion(caller, param.id, query.page),
});

mount("GET /api/v1/screens/{id}/versions", {
  summary: "A screen through its board's versions",
  description:
    "The newest 30 versions of the screen's board, the newest first, each with the screen as it was, `null` where it was not there, and whether its file is another than in the version before. For who may look at the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "SCREEN_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => screenVersions(caller, param.id),
});

mount("POST /api/v1/boards/{id}/versions", {
  summary: "Name the board's state",
  description:
    "The board's state now, kept as a named version for as long as the board, by who may edit it.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "BOARD_NOT_FOUND"],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await nameVersion(caller, param.id, json.name);
    return { data, location: pathOf("/api/v1/versions/{id}", { id: data.id }) };
  },
});

mount("POST /api/v1/boards/{id}/deliveries", {
  summary: "Mark as delivered",
  description:
    "The whole board, a section or a screen marked delivered as `state` says it was looked at, by who may comment on the board: what changes from then on is said against it (`GET /api/v1/boards/{id}/delivery`). Refused, `REVISION_CHANGED`, when it was written since. Kept in the history as a version, the newest as long as the board, one a later delivery carried on for 30 days.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "SECTION_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "REVISION_CHANGED",
  ],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await deliverBoard(caller, param.id, json);
    return { data, location: pathOf("/api/v1/versions/{id}", { id: data.id }) };
  },
});

mount("POST /api/v1/versions/{id}/restore", {
  summary: "Restore a version",
  description:
    "The board's state now is first kept as a version, answered as `kept`, then the whole board returns to the one named: its pages, what each held, and every screen with the file it showed. A screen or a page the restore removes goes to the archives; what it brings back leaves them. Refused whole past the organization's bounds. By who may edit the board; an agent's link needs `delete` too when the restore takes something off the board, and `write_screens` when it brings back a screen or changes a screen's file.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "VERSION_NOT_FOUND",
    "ORGANIZATION_BOUNDS_REACHED",
  ],
  handler: ({ caller, input: { param } }) => restoreVersion(caller, param.id),
});

export { router as versionsRoutes };
