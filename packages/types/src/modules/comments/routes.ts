import { idParamSchema } from "../../inputs";
import { answers, inOrganization, type Routes } from "../../route-entries";
import { threadSchema } from "./dto";
import {
  createCommentSchema,
  createThreadSchema,
  handledThreadSchema,
  handThreadSchema,
  listThreadsQuerySchema,
} from "./inputs";

/**
 * Who may is the service's: `accessOf` on the thread's board, `comment` to write and resolve,
 * `view` to read (`docs/features/comments/comments.md`). An agent reads, pins, answers and says a
 * thread handled with `comment`; handing, taking back and resolving are a person's alone.
 */
export const COMMENTS_ROUTES = {
  "GET /api/v1/boards/{id}/threads": inOrganization(answers(threadSchema.array()), {
    input: { param: idParamSchema, query: listThreadsQuerySchema },
    agent: "read",
  }),
  "POST /api/v1/screens/{id}/threads": inOrganization(answers(threadSchema, 201), {
    input: { param: idParamSchema, json: createThreadSchema },
    contract: { idempotencyKey: "optional" },
    agent: "comment",
  }),
  "POST /api/v1/threads/{id}/comments": inOrganization(answers(threadSchema), {
    input: { param: idParamSchema, json: createCommentSchema },
    contract: { idempotencyKey: "optional" },
    agent: "comment",
  }),
  "POST /api/v1/threads/{id}/hand": inOrganization(answers(threadSchema), {
    input: { param: idParamSchema, json: handThreadSchema },
    agent: "never",
  }),
  "DELETE /api/v1/threads/{id}/hand": inOrganization(answers(threadSchema), {
    input: { param: idParamSchema },
    agent: "never",
  }),
  "POST /api/v1/threads/{id}/handled": inOrganization(answers(threadSchema), {
    input: { param: idParamSchema, json: handledThreadSchema },
    agent: "comment",
  }),
  "POST /api/v1/threads/{id}/resolve": inOrganization(answers(threadSchema), {
    input: { param: idParamSchema },
    agent: "never",
  }),
  "POST /api/v1/threads/{id}/reopen": inOrganization(answers(threadSchema), {
    input: { param: idParamSchema },
    agent: "never",
  }),
  // An agent's queue: the threads handed to it that it has not handled; a person's, their links'.
  "GET /api/v1/agent/threads": inOrganization(answers(threadSchema.array()), {
    agent: "read",
  }),
} as const satisfies Routes;
