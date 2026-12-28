import { moduleRoutes } from "../routing";
import { openContext, openRoom, postMoves, tellVisitor, tellVisitorMove } from "./service";

const { router, mount } = moduleRoutes("live");

mount("POST /api/v1/boards/{id}/live", {
  summary: "Join a board's room",
  description:
    "Server-sent events while the caller may view the board, a guest's share included: `joined` first, with the key this tab posts its moves with, its own person and the heartbeat's period; then the others' tabs, never its own person's: `present` (who, on which page, and the screen before them when they play the prototype), `moved` (their cursor, what they drag as it moves: the roots of what they hold and one offset from their stored places, and the screen they play), `left`; and a `heartbeat` every 10 seconds with a fresh key, the last one lapsing three heartbeats after it was given. Who is there and where is stored nowhere. Each heartbeat reads the caller's standing and access again: once either is gone the tab hears `ended` with `ACCESS_ENDED`, and the stream closes. A board the caller may not reach answers 404; a ninth room of one person on one server, or one past its client address's streams, 429, a server that cannot hold one 503, each with `Retry-After`.",
  errors: ["BOARD_NOT_FOUND", "RATE_LIMITED", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, request, clientAddress, input: { param } }) =>
    openRoom(caller, param.id, clientAddress, request),
});

mount("POST /api/v1/live/moves", {
  summary: "Post a tab's cursor and drag",
  description:
    "With the key a room's `joined` or last `heartbeat` gave this tab, signed by the API, which names its tab, its person, its board and its organization: any server takes it, no session is read and no write budget spent, since a cursor moves 20 times a second. Answered 204 at once and carried to the others within a frame; the cursor and the drag are stored nowhere. `context`, the selection and the part in view, is kept for the person's own agents, written at most once a second and sent to no one, until the tab leaves. A key not signed here, or past its life, answers 404 `BOARD_NOT_FOUND`: the tab joins again. Past 30 a second for one tab on one server, 429 `RATE_LIMITED` with `Retry-After`.",
  errors: ["VALIDATION_ERROR", "BOARD_NOT_FOUND", "RATE_LIMITED"],
  handler: ({ input: { json } }) => {
    postMoves(json);
  },
});

mount("POST /api/v1/public/board/presence", {
  summary: "Say a public link's reader is there",
  description:
    "Sent by the page of a board's public link every 10 seconds, and once with `leaving` as its reader goes, and alike by a page that plays its prototype, by that link or by a published prototype's address, with the screen before its reader as it changes: those on the board are told a visitor is there, a tab named by its browser, with no name, no picture and nothing of an account, and let it go once it is unheard for three heartbeats. The reader opens no room and hears nothing of anyone. A screen the token does not show is told to no one, and the answer is the same. A token that opens no board answers 404; past 180 a minute for one client address, 429 `RATE_LIMITED` with `Retry-After`.",
  errors: ["VALIDATION_ERROR", "BOARD_NOT_FOUND", "RATE_LIMITED"],
  handler: ({ clientAddress, input: { json } }) => tellVisitor(json, clientAddress),
});

mount("POST /api/v1/public/board/moves", {
  summary: "Post a public link's reader's cursor",
  description:
    "Sent by the page of a board's public link as its reader's pointer moves, at the pace a tab sends its own: those on that page see the cursor, named a visitor. The token is the board's own; the reader hears nothing back. Past 30 a second for one reader, or 300 for one client address, on one server, 429 `RATE_LIMITED` with `Retry-After`.",
  errors: ["VALIDATION_ERROR", "BOARD_NOT_FOUND", "RATE_LIMITED"],
  handler: ({ clientAddress, input: { json } }) => tellVisitorMove(json, clientAddress),
});

mount("GET /api/v1/live/context", {
  summary: "Read what the caller's own person has open",
  description:
    "The board and the page the caller's person has open in their freshest tab, what they selected there and the part in view, in the page's coordinates: what an agent link reads to act on \"this one\" with no path given. Never another person's. `open` is `null` while no tab of theirs showed a board for three heartbeats, and on a board the caller's link does not open.",
  errors: [],
  handler: ({ caller }) => openContext(caller),
});

export { router as liveRoutes };
