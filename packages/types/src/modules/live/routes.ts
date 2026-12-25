import { idParamSchema } from "../../inputs";
import {
  answers,
  forAnyone,
  inOrganization,
  listens,
  NO_CONTENT,
  type Routes,
} from "../../route-entries";
import { liveEventSchema, liveOpenSchema } from "./dto";
import { liveMovesSchema, publicMovesSchema, publicPresenceSchema } from "./inputs";

/**
 * A board's room: opened by who may view it, its moves posted with the room's key, which names the
 * tab, its person and its board, so a move costs no session read and no write budget. An agent link
 * joins as a listener alone: no presence, no key for moves.
 */
export const LIVE_ROUTES = {
  "POST /api/v1/boards/{id}/live": inOrganization(listens(liveEventSchema), {
    agent: "read",
    input: { param: idParamSchema },
  }),
  "POST /api/v1/live/moves": forAnyone(NO_CONTENT, { input: { json: liveMovesSchema } }),
  // BRD-41: who reads a board by its public link is told to those on it; they hear nothing back.
  "POST /api/v1/public/board/presence": forAnyone(NO_CONTENT, {
    input: { json: publicPresenceSchema },
  }),
  // BRD-08: a visitor's cursor, seen by those on the page; the visitor hears nothing back.
  "POST /api/v1/public/board/moves": forAnyone(NO_CONTENT, {
    input: { json: publicMovesSchema },
  }),
  // What the caller's own person looks at: a link reads its person's, for its `context` tool.
  "GET /api/v1/live/context": inOrganization(answers(liveOpenSchema), { agent: "read" }),
} as const satisfies Routes;
