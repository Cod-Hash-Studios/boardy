import { idParamSchema } from "../../inputs";
import { answers, forAnyone, inOrganization, NO_CONTENT, type Routes } from "../../route-entries";
import {
  boardCardSchema,
  boardFoundSchema,
  boardSchema,
  pageChangesResultSchema,
  pageSchema,
  playSchema,
  publicationSchema,
  publicBoardSchema,
  publicLinkSchema,
  publicPrototypeSchema,
  recentBoardSchema,
  sentThingsSchema,
} from "./dto";
import {
  boardQuerySchema,
  createBoardSchema,
  createPageSchema,
  createPublicationSchema,
  listBoardsQuerySchema,
  pageChangesSchema,
  playQuerySchema,
  publicBoardQuerySchema,
  publicPrototypeQuerySchema,
  searchBoardsQuerySchema,
  sendThingsSchema,
  setPublicLinkSchema,
  updateBoardSchema,
  updatePageSchema,
  updatePublicationSchema,
} from "./inputs";

/** Who may is the service's: `accessOf` on the board or its project, a guest's share included. */
export const BOARDS_ROUTES = {
  // BRD-45: the organization's boards the caller may open, by name, whatever their project.
  "GET /api/v1/boards": inOrganization(answers(boardFoundSchema.array()), {
    input: { query: searchBoardsQuerySchema },
    agent: "read",
  }),
  // BRD-49: the boards the caller may open, whatever their project, the last changed first.
  "GET /api/v1/recent-boards": inOrganization(answers(recentBoardSchema.array()), {
    agent: "read",
  }),
  "GET /api/v1/projects/{id}/boards": inOrganization(answers(boardCardSchema.array()), {
    input: { param: idParamSchema, query: listBoardsQuerySchema },
    agent: "read",
  }),
  "POST /api/v1/projects/{id}/boards": inOrganization(answers(boardSchema, 201), {
    input: { param: idParamSchema, json: createBoardSchema },
    contract: { idempotencyKey: "optional" },
    agent: "manage",
  }),
  // An agent link reads it within its scope: the door's first route.
  "GET /api/v1/boards/{id}": inOrganization(answers(boardSchema), {
    input: { param: idParamSchema, query: boardQuerySchema },
    contract: { sealed: true },
    agent: "read",
  }),
  "PATCH /api/v1/boards/{id}": inOrganization(answers(boardSchema), {
    input: { param: idParamSchema, json: updateBoardSchema },
    contract: { ifMatch: true },
    agent: "manage",
  }),
  "DELETE /api/v1/boards/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    agent: "delete",
  }),
  // BRD-41: the public link is a sharing: who may share reads it and sets it, never an agent.
  "GET /api/v1/boards/{id}/public-link": inOrganization(answers(publicLinkSchema), {
    input: { param: idParamSchema },
    act: "share",
    agent: "never",
  }),
  "PUT /api/v1/boards/{id}/public-link": inOrganization(answers(publicLinkSchema), {
    input: { param: idParamSchema, json: setPublicLinkSchema },
    act: "share",
    agent: "never",
  }),
  "GET /api/v1/public/board": forAnyone(answers(publicBoardSchema), {
    input: { query: publicBoardQuerySchema },
  }),
  // BRD-70: a published prototype is a sharing too, one of several: never an agent's to make.
  "GET /api/v1/boards/{id}/publications": inOrganization(answers(publicationSchema.array()), {
    input: { param: idParamSchema },
    act: "share",
    agent: "never",
  }),
  "POST /api/v1/boards/{id}/publications": inOrganization(answers(publicationSchema, 201), {
    input: { param: idParamSchema, json: createPublicationSchema },
    act: "share",
    contract: { idempotencyKey: "optional" },
    agent: "never",
  }),
  "PATCH /api/v1/publications/{id}": inOrganization(answers(publicationSchema), {
    input: { param: idParamSchema, json: updatePublicationSchema },
    act: "share",
    agent: "never",
  }),
  "DELETE /api/v1/publications/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    act: "share",
    agent: "never",
  }),
  "GET /api/v1/public/prototype": forAnyone(answers(publicPrototypeSchema), {
    input: { query: publicPrototypeQuerySchema },
  }),
  "GET /api/v1/boards/{id}/play": inOrganization(answers(playSchema), {
    input: { param: idParamSchema, query: playQuerySchema },
    agent: "read",
  }),
  "POST /api/v1/boards/{id}/pages": inOrganization(answers(pageSchema, 201), {
    input: { param: idParamSchema, json: createPageSchema },
    contract: { idempotencyKey: "optional" },
    agent: "arrange",
  }),
  "GET /api/v1/pages/{id}": inOrganization(answers(pageSchema), {
    input: { param: idParamSchema },
    contract: { etag: true },
    agent: "read",
  }),
  "PATCH /api/v1/pages/{id}": inOrganization(answers(pageSchema), {
    input: { param: idParamSchema, json: updatePageSchema },
    contract: { ifMatch: true },
    agent: "arrange",
  }),
  "DELETE /api/v1/pages/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    agent: "delete",
  }),
  // No If-Match: a `base` per change, judged by the server against what it writes
  // (`docs/features/boards/board.md`, BRD-29).
  "POST /api/v1/pages/{id}/changes": inOrganization(answers(pageChangesResultSchema), {
    input: { param: idParamSchema, json: pageChangesSchema },
    contract: { idempotencyKey: "required" },
    agent: "arrange",
  }),
  // BRD-72: a `base` for the whole, for the same reason.
  "POST /api/v1/pages/{id}/sent-things": inOrganization(answers(sentThingsSchema), {
    input: { param: idParamSchema, json: sendThingsSchema },
    contract: { idempotencyKey: "required" },
    agent: "arrange",
  }),
  "DELETE /api/v1/nodes/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    agent: "delete",
  }),
} as const satisfies Routes;
