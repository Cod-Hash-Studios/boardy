import { pathOf } from "@app/types";
import { moduleRoutes } from "../routing";
import {
  addComment,
  createThread,
  handedThreads,
  handThread,
  listThreads,
  markHandled,
  resolveThread,
  takeBackThread,
} from "./service";

/** HTTP only: each operation calls one use case in `./service.ts`. */
const { router, mount } = moduleRoutes("comments");

mount("GET /api/v1/boards/{id}/threads", {
  summary: "A board's threads",
  description:
    "The threads pinned on the board's screens, the newest first, each with its remarks: the open ones, or with `state=resolved` the resolved ones. A thread whose screen is in the archives is left out and comes back with it. For who may look at the board; one they may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) =>
    listThreads(caller, param.id, query.state ?? "open"),
});

mount("POST /api/v1/screens/{id}/threads", {
  summary: "Pin a thread on a screen",
  description:
    "A thread at a place of the screen, `x` and `y` a share of its width and height, with its first remark, plain text. For who may comment on the screen's board; a screen they may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "SCREEN_NOT_FOUND"],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await createThread(caller, param.id, json);
    return {
      data,
      location: `${pathOf("/api/v1/boards/{id}/threads", { id: data.boardId })}`,
    };
  },
});

mount("POST /api/v1/threads/{id}/comments", {
  summary: "Answer in a thread",
  description:
    "A remark added to the thread, plain text, by who may comment on its board. Those who wrote in it before are notified, by their own choices.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "THREAD_NOT_FOUND"],
  handler: ({ caller, input: { param, json } }) => addComment(caller, param.id, json),
});

mount("POST /api/v1/threads/{id}/hand", {
  summary: "Hand a thread to one's agent",
  description:
    "The thread joins the queue of one of the caller's own live agent links, which reads it at its next pass; handed again, it is no longer said handled. Another person's link, or a withdrawn one, answers 403 `AGENT_LINK_NOT_YOURS`.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "THREAD_NOT_FOUND",
    "AGENT_LINK_NOT_YOURS",
  ],
  handler: ({ caller, input: { param, json } }) => handThread(caller, param.id, json.agentLinkId),
});

mount("DELETE /api/v1/threads/{id}/hand", {
  summary: "Take a thread back from an agent",
  description:
    "By who handed it, or by who may edit its board: the thread leaves the agent's queue. One not handed answers as it is.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "THREAD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => takeBackThread(caller, param.id),
});

mount("POST /api/v1/threads/{id}/handled", {
  summary: "Say a thread handled",
  description:
    "By the agent link holding the thread alone, with what it did if it says so, added as a remark; anyone else answers 403 `THREAD_NOT_HANDED_TO_YOU`. The thread stays open: a person resolves it.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "THREAD_NOT_FOUND",
    "THREAD_NOT_HANDED_TO_YOU",
  ],
  handler: ({ caller, input: { param, json } }) => markHandled(caller, param.id, json),
});

mount("POST /api/v1/threads/{id}/resolve", {
  summary: "Resolve a thread",
  description:
    "By who may comment on its board: its pin leaves the board, and it stays readable among the resolved ones. One already resolved answers as it is.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "THREAD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => resolveThread(caller, param.id, true),
});

mount("POST /api/v1/threads/{id}/reopen", {
  summary: "Reopen a thread",
  description: "By who may comment on its board: a resolved thread is open again, its pin back.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "THREAD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => resolveThread(caller, param.id, false),
});

mount("GET /api/v1/agent/threads", {
  summary: "The threads handed to an agent",
  description:
    "An agent link's queue: the open threads handed to it that it has not said handled, the oldest first, on the boards it still reaches. To a person, those handed to their own links.",
  errors: ["NO_ACTIVE_ORGANIZATION"],
  handler: ({ caller }) => handedThreads(caller),
});

export { router as commentsRoutes };
