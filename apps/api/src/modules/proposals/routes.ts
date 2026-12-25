import { pathOf } from "@app/types";
import { moduleRoutes } from "../routing";
import {
  changeProposal,
  clientProposals,
  createMix,
  createProposal,
  createProposalLink,
  decideProposal,
  deleteProposal,
  getProposal,
  listDecisions,
  listProposalLinks,
  listProposals,
  proposalImage,
  readMix,
  revokeProposalLink,
  sendOpinion,
} from "./service";

/** HTTP only: each operation calls one use case in `./service.ts`. */
const { router, mount } = moduleRoutes("proposals");

const REFUSED = ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN"] as const;
const WRITTEN = [
  ...REFUSED,
  "SCREEN_NOT_FOUND",
  "SECTION_NOT_FOUND",
  "REVISION_CHANGED",
  "ORGANIZATION_BOUNDS_REACHED",
  "FILE_TOO_LARGE",
  "FILE_TYPE_REFUSED",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
] as const;

mount("GET /api/v1/boards/{id}/proposals", {
  summary: "A board's proposals",
  description:
    "The proposals behind the board's screens and sections, the newest first, each with its page for every screen it changes; `state` keeps those open, kept or discarded. One whose screens are in the archives is left out and comes back with them. For who may look at the board; one they may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param, query } }) => listProposals(caller, param.id, query.state),
});

mount("POST /api/v1/boards/{id}/proposals", {
  summary: "Propose something for a screen or a section",
  description:
    "Kept as what it changes: variables (`mood`), elements or whole files (`layout`), words and images (`content`), put on the screen in the order layout, content, mood. An element is named by a selector that finds it alone; the server gives it an id in the file. The proposal takes the first free letter there. `base` refuses 412 when a screen was written since it was read. For who may edit the board.",
  errors: [...WRITTEN, "BOARD_NOT_FOUND", "CONFLICT"],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await createProposal(caller, param.id, json);
    return { data, location: pathOf("/api/v1/proposals/{id}", { id: data.id }) };
  },
});

mount("GET /api/v1/boards/{id}/mix", {
  summary: "Several proposals mixed, before any is written",
  description:
    "The proposals behind one screen (`screen`, its id) or one section, mixed: the variables of one (`mood`), the elements of another (`layout`), the words and images of a third (`content`), or one element of a proposal alone (`block`, `<proposal>.<screen>.<element>`). Each screen has the address that shows it so, and says what was asked for and has no place in it. With nothing named, it answers the blocks that may be taken. For who may look at the board.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "SECTION_NOT_FOUND",
    "NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, query } }) => readMix(caller, param.id, query),
});

mount("POST /api/v1/boards/{id}/mixes", {
  summary: "Make a proposal of a mix",
  description:
    "One proposal more behind the same place, under its own letter, which says what it was mixed from and is decided of as any other. 412 when a proposal it takes from was written since the revision named, or a screen while it was made. For a person who may edit the board.",
  errors: [...WRITTEN, "BOARD_NOT_FOUND", "NOT_FOUND", "CONFLICT"],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await createMix(caller, param.id, json);
    return { data, location: pathOf("/api/v1/proposals/{id}", { id: data.id }) };
  },
});

mount("GET /api/v1/proposals/{id}", {
  summary: "One proposal, with what it changes",
  description:
    "The proposal and its difference, each element by its id in the screen's file. For who may look at its board; one they may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param } }) => getProposal(caller, param.id),
});

mount("GET /api/v1/proposals/{id}/image", {
  summary: "A proposal's image",
  description:
    "One of its screens (`screen`, its id) as it shows it, 640 (`small`) or 1280 (`large`) pixels wide, in the answer itself in base64 once drawn for what both hold now; `drawing` meanwhile: ask again, or with `wait`, answered once it is drawn, within 20 seconds. For who may look at its board; one they may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param, query } }) => proposalImage(caller, param.id, query),
});

mount("PUT /api/v1/proposals/{id}", {
  summary: "Write a proposal again",
  description:
    "The whole proposal replaced, against its screens as they are now, under the same letter. One already decided is open again; one that was kept still gives its screens back what they were, and refuses to leave one of them out. For who may edit its board.",
  errors: [...WRITTEN, "NOT_FOUND", "CONFLICT"],
  handler: ({ caller, input: { param, json }, revision }) =>
    changeProposal(caller, param.id, revision, json),
});

mount("DELETE /api/v1/proposals/{id}", {
  summary: "Delete a proposal",
  description:
    "For good, its letter free again; its screens stay as they are. By a person who may edit its board.",
  errors: [...REFUSED, "NOT_FOUND"],
  handler: ({ caller, input: { param }, revision }) => deleteProposal(caller, param.id, revision),
});

mount("PUT /api/v1/proposals/{id}/decision", {
  summary: "Decide of a proposal",
  description:
    "`kept` writes what the proposal shows in its screens, as an ordinary version of each, and discards the others behind the same screen or section; `discarded` sets it aside; `open` takes the decision back. One kept no more gives each of its screens that nobody wrote since what it was before. 409 when keeping it would write over what was written on a screen since the proposal was, unless `overwrite` is sent. The reason may be left empty. An agent hands on what its person decided, never its own choice, with their words in `said`: the decision is signed by both.",
  errors: [...WRITTEN, "NOT_FOUND", "BOARD_NOT_FOUND", "CONFLICT"],
  handler: ({ caller, input: { param, json }, revision }) =>
    decideProposal(caller, param.id, revision, json),
});

mount("GET /api/v1/boards/{id}/decisions", {
  summary: "What was decided on a board",
  description:
    "The proposals kept and discarded, the last decided first, each with why, by whom, and the screens it is about. For who may look at the board; one they may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param } }) => listDecisions(caller, param.id),
});

mount("GET /api/v1/boards/{id}/proposal-links", {
  summary: "The links a board's clients open",
  description:
    "Those still open, the newest first, each with its client's name, the places it shows and its end; never its token. For who may share the board.",
  errors: [...REFUSED, "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => listProposalLinks(caller, param.id),
});

mount("POST /api/v1/boards/{id}/proposal-links", {
  summary: "Make a client's link",
  description:
    "A link for one client to the proposals of some places, screens or sections that have some, for 7, 30 or 90 days. Its token is answered once and kept as its hash alone.",
  errors: [...REFUSED, "BOARD_NOT_FOUND", "NOT_FOUND", "CONFLICT"],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await createProposalLink(caller, param.id, json);
    return { data, location: pathOf("/api/v1/boards/{id}/proposal-links", { id: param.id }) };
  },
});

mount("DELETE /api/v1/proposal-links/{id}", {
  summary: "Take a client's link back",
  description: "It opens nothing from then on, its pages included. What was said through it stays.",
  errors: [...REFUSED, "NOT_FOUND"],
  handler: ({ caller, input: { param } }) => revokeProposalLink(caller, param.id),
});

mount("GET /api/v1/public/proposals", {
  summary: "What a client's link opens",
  description:
    "The open proposals of the link's places, each page at an address of its own that shows it alone, and what was said through the link: nothing else of the board, its people or its organization. A token that opens nothing answers 404, whatever it once named.",
  errors: ["VALIDATION_ERROR", "NOT_FOUND", "RATE_LIMITED", "SERVICE_UNAVAILABLE"],
  handler: ({ clientAddress, input: { query } }) => clientProposals(query.token, clientAddress),
});

mount("POST /api/v1/public/proposals/opinions", {
  summary: "Say which proposal a client prefers",
  description:
    "One opinion a place and a link, the last said standing; it decides nothing. 409 when what it shows is no more the `version` looked at, or when it is open no more.",
  errors: ["VALIDATION_ERROR", "NOT_FOUND", "CONFLICT", "RATE_LIMITED"],
  handler: ({ clientAddress, input: { json } }) => sendOpinion(json, clientAddress),
});

export { router as proposalsRoutes };
