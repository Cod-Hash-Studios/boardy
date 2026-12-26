import { pathOf } from "@app/types";
import { moduleRoutes } from "../routing";
import { archiveNodeById, changePage } from "./changes";
import { sendThings } from "./moves";
import { publicLinkOf, readPublicBoard, setPublicLink } from "./public-link";
import {
  cutPublication,
  listPublications,
  publishPrototype,
  readPublicPrototype,
  updatePublication,
} from "./publications";
import {
  archiveBoard,
  archivePage,
  createBoard,
  createPage,
  getBoard,
  getPage,
  listBoards,
  playBoard,
  recentBoards,
  searchBoards,
  updateBoard,
  updatePage,
} from "./service";

/** HTTP only: each operation calls one use case in `./service.ts` or `./changes.ts`. */
const { router, mount } = moduleRoutes("boards");

mount("GET /api/v1/boards", {
  summary: "Search the organization's boards",
  description:
    "The live boards of the organization the caller may open whose name holds each word of `q`, an accent read as its letter, whatever their project, by name, fifty at most: what the board's menu searches. A board the caller may not open is not among them.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION"],
  handler: ({ caller, input: { query } }) => searchBoards(caller, query.q),
});

mount("GET /api/v1/recent-boards", {
  summary: "The recent boards",
  description:
    "The organization's live boards the caller may open, whatever their project, the last changed first, twenty-four at most; each as a project's list shows it, with its project's name.",
  errors: ["NO_ACTIVE_ORGANIZATION"],
  handler: ({ caller }) => recentBoards(caller),
});

mount("GET /api/v1/projects/{id}/boards", {
  summary: "A project's boards",
  description:
    "The live boards of the project the caller may open, the last changed first, those whose name holds each word of `q`; each with its pages, its screens, its people and its last change.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "PROJECT_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) => listBoards(caller, param.id, query.q),
});

mount("POST /api/v1/projects/{id}/boards", {
  summary: "Make a board",
  description:
    "A board in the project, by who may edit it, with one empty page. Refused past the project's 200 live boards.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PROJECT_NOT_FOUND",
    "BOARD_LIMIT_REACHED",
  ],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await createBoard(caller, param.id, json);
    return { data, location: pathOf("/api/v1/boards/{id}", { id: data.id }) };
  },
});

mount("GET /api/v1/boards/{id}", {
  summary: "A board",
  description:
    "Its tabs, the page asked for (else its first) with its zones, sections, objects and screens, and the caller's access. One the caller may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) => getBoard(caller, param.id, query.page),
});

mount("PATCH /api/v1/boards/{id}", {
  summary: "Rename a board, or change its background",
  description:
    "Its name, what its pages are drawn on, or both, by who may edit it, against the revision read. A background of null gives the page's own back.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param, json }, revision }) =>
    updateBoard(caller, param.id, revision, json),
});

mount("DELETE /api/v1/boards/{id}", {
  summary: "Delete a board",
  description:
    "Into the archives with its pages, for 30 days; it answers no one meanwhile, its shares kept for its restore.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => archiveBoard(caller, param.id),
});

mount("GET /api/v1/boards/{id}/public-link", {
  summary: "A board's public link",
  description:
    "Its token, or null while the board is private, as every board is until its link is made. For who may share the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => publicLinkOf(caller, param.id),
});

mount("PUT /api/v1/boards/{id}/public-link", {
  summary: "Make a board public, or private again",
  description:
    "Made, anyone holding the link reads the board, signed out, and writes nothing. Made twice it is the same link; taken back, its token names nothing ever again.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param, json } }) => setPublicLink(caller, param.id, json.enabled),
});

mount("GET /api/v1/public/board", {
  summary: "A board, by its public link",
  description:
    "Its name, its tabs and the page asked for (else its first), for anyone holding the link: nothing of its organization, its project or its people. A token that names no live board answers as no board.",
  errors: ["VALIDATION_ERROR", "BOARD_NOT_FOUND", "RATE_LIMITED"],
  handler: ({ clientAddress, input: { query } }) =>
    readPublicBoard(query.token, query.page, clientAddress),
});

mount("GET /api/v1/boards/{id}/publications", {
  summary: "A board's published prototypes",
  description:
    "Each prototype of the board published at an address of its own, the first made first: its token, the page or the section it shows, its start and its format, and whether its address opens now. For who may share the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => listPublications(caller, param.id),
});

mount("POST /api/v1/boards/{id}/publications", {
  summary: "Publish a prototype",
  description:
    "A page of the board, or one of its sections alone, played by anyone who holds the address, signed out. Fifty a board at most. A start that is none of its screens is as none.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PAGE_NOT_FOUND",
    "NODE_NOT_FOUND",
    "PUBLICATION_LIMIT_REACHED",
  ],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await publishPrototype(caller, param.id, json);
    return { data, location: pathOf("/api/v1/publications/{id}", { id: data.id }) };
  },
});

mount("PATCH /api/v1/publications/{id}", {
  summary: "Change a published prototype",
  description:
    "Its name, the screen it starts at or its format, its address kept. What it shows is not changed: another is published.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "PUBLICATION_NOT_FOUND"],
  handler: ({ caller, input: { param, json } }) => updatePublication(caller, param.id, json),
});

mount("DELETE /api/v1/publications/{id}", {
  summary: "Cut a published prototype",
  description: "Its token names nothing ever again.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "PUBLICATION_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => cutPublication(caller, param.id),
});

mount("GET /api/v1/public/prototype", {
  summary: "A published prototype, by its address",
  description:
    "Its name, its format and its screens in the board's order, by path, with the links between them, for anyone holding the address: nothing of the board around it, its organization, its project or its people. A token never made, cut, or whose section, page, board or project is archived answers the same 404.",
  errors: ["VALIDATION_ERROR", "PUBLICATION_NOT_FOUND", "RATE_LIMITED"],
  handler: ({ clientAddress, input: { query } }) => readPublicPrototype(query.token, clientAddress),
});

mount("GET /api/v1/boards/{id}/play", {
  summary: "Play a board",
  description:
    "The screens of the page asked for (else the board's first), in the board's order, each at a signed, short-lived address.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) => playBoard(caller, param.id, query.page),
});

mount("POST /api/v1/boards/{id}/pages", {
  summary: "Add a page",
  description: "A page among the board's tabs, at the position asked for, by who may edit it.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PAGE_LIMIT_REACHED",
  ],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await createPage(caller, param.id, json);
    return { data, location: pathOf("/api/v1/pages/{id}", { id: data.id }) };
  },
});

mount("GET /api/v1/pages/{id}", {
  summary: "A page",
  description: "Its zones, sections, objects and screens.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "PAGE_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => getPage(caller, param.id),
});

mount("PATCH /api/v1/pages/{id}", {
  summary: "Rename or move a page",
  description: "Its name, or its place among the tabs, against the revision read.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "PAGE_NOT_FOUND"],
  handler: ({ caller, input: { param, json }, revision }) =>
    updatePage(caller, param.id, revision, json),
});

mount("DELETE /api/v1/pages/{id}", {
  summary: "Delete a page",
  description: "Into the archives with what it holds, for 30 days. A board keeps one page.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PAGE_NOT_FOUND",
    "PAGE_IS_LAST",
  ],
  handler: ({ caller, input: { param } }) => archivePage(caller, param.id),
});

mount("POST /api/v1/pages/{id}/changes", {
  summary: "Change a page's arrangement",
  description:
    "A batch of gestures, in one transaction: zones, sections and objects made, moved, resized, renamed, dropped or removed, and screens moved. A `remove` with `release` first hands what a zone or a section holds to where it was (a zone its screens to the page, a section its screens and sections to its parent), then archives it. With `drawings`, each zone or section moved takes the objects lying entirely inside it, but those the batch places itself; without it they stay. An agent's link needs `delete` for a `remove`. A `restore` brings back a zone or a section the caller deleted, with what it held; every `restore` is applied before the batch's other changes. A change carrying `base` is applied only if what it writes was not changed by another batch since that revision; else it is skipped `changed`, with the facet another wrote (`place` or `look`); a change without `base` is applied, the last write winning. A change the page's state since makes impossible (archived or removed, too deep, a cycle, a parent on another page, an id taken, a full page, past the organization's bounds, held by what waits archived or a zone holding a section) is answered in `skipped` with its reason, never refused. Only a malformed batch is.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PAGE_NOT_FOUND",
    "NODE_PARENT_INVALID",
  ],
  handler: ({ caller, input: { param, json } }) => changePage(caller, param.id, json),
});

mount("POST /api/v1/pages/{id}/sent-things", {
  summary: "Send things to another page",
  description:
    "Zones, sections, drawings and screens of the page sent to another page of its board, in one transaction: all go, or none does. Each goes with all it holds, at any depth, its ids kept, so its history, its comments and its links are too; one held by another of them goes with it. `parentId` is the zone or the section that takes it there, null the page itself, and `x`, `y` where it lands, its own place when absent. With `drawings`, each zone or section takes the drawings nothing holds that lie entirely inside it. With `base`, the revision of this page the caller read, refused when another placed one of them since. A prototype's start does not follow: `started` names the screen this page started at, and `starts` gives the other page a start when it has none.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PAGE_NOT_FOUND",
    "NODE_NOT_FOUND",
    "NODE_PARENT_INVALID",
    "NODE_PARENT_ON_OTHER_PAGE",
    "SECTION_TOO_DEEP",
    "PAGE_FULL",
    "THINGS_CHANGED",
  ],
  handler: ({ caller, input: { param, json } }) => sendThings(caller, param.id, json),
});

mount("DELETE /api/v1/nodes/{id}", {
  summary: "Delete a zone or a section",
  description:
    "Into the archives with what it holds, for 30 days. An object is removed by the page's batch.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "NODE_NOT_FOUND",
    "NODE_NOT_ARCHIVED",
  ],
  handler: ({ caller, input: { param } }) => archiveNodeById(caller, param.id),
});

export { router as boardsRoutes };
