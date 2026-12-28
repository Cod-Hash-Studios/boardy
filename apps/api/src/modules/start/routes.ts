import { moduleRoutes } from "../routing";
import { beginAgain, beginStart, endStart, readStart, updateStart } from "./service";

const { router, mount } = moduleRoutes("start");

mount("GET /api/v1/start", {
  summary: "Where the caller's start stands",
  description:
    "What a person nobody invited said they want to make, their references and the step they left it at, for any browser or the desktop app to go on. `null` when none goes on: never begun, ended, or its board archived.",
  handler: async ({ caller }) => ({ start: await readStart(caller.user) }),
});

mount("POST /api/v1/start", {
  summary: "Begin the start",
  description:
    "Finishes the onboarding of who was invited nowhere: their name, an organization named after them, then a project and its board named after their words, all of it or nothing. Whoever something waits for is refused: their onboarding opens it.",
  errors: ["VALIDATION_ERROR", "USER_NOT_FOUND", "ONBOARDING_DONE", "START_INVITED"],
  handler: async ({ caller, input: { json } }) => ({
    data: await beginStart(caller, json),
    location: "/api/v1/start",
  }),
});

mount("POST /api/v1/start/again", {
  summary: "Begin another start",
  description:
    "For who has an organization already: a project and its board named after their words, in the organization they have open, and a start that goes on with them. The start that went on before is over, its board kept.",
  errors: ["VALIDATION_ERROR", "FORBIDDEN"],
  handler: async ({ caller, input: { json } }) => ({
    data: await beginAgain(caller, json),
    location: "/api/v1/start",
  }),
});

mount("PATCH /api/v1/start", {
  summary: "Change the start",
  description:
    "The step it stands at, its words or its references, whole. A pasted link is an https address, read by the person's own agent and never by this server.",
  errors: ["VALIDATION_ERROR", "START_NOT_FOUND"],
  handler: ({ caller, input: { json } }) => updateStart(caller.user, json),
});

mount("DELETE /api/v1/start", {
  summary: "End the start",
  description: "Skipped or done, it never comes back. Ended already, nothing changes.",
  handler: ({ caller }) => endStart(caller.user),
});

export { router as startRoutes };
