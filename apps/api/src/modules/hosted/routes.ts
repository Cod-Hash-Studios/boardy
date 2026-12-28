import { moduleRoutes } from "../routing";
import {
  beginHostedSignIn,
  finishHostedSignIn,
  followHosted,
  readHostedAgent,
  runHosted,
  stopHosted,
  unplugHosted,
} from "./service";

const { router, mount } = moduleRoutes("hosted");

mount("GET /api/v1/hosted-agent", {
  summary: "The caller's hosted agent",
  description:
    "Whether the agent hosted for the caller is plugged in, and the plan it says it has. A deployment that hosts none answers 404 `HOSTED_AGENT_OFF`, as on every operation here. Refused while impersonating.",
  errors: ["HOSTED_AGENT_OFF", "FORBIDDEN", "SERVICE_UNAVAILABLE"],
  handler: ({ caller }) => readHostedAgent(caller),
});

mount("POST /api/v1/hosted-agent/sign-in", {
  summary: "Begin plugging the agent in",
  description:
    "The address of the provider's own sign-in page, printed by the provider's own program, for one of the accounts it takes. The page gives a code, which the next operation takes, within ten minutes. A sign-in begun earlier is over.",
  errors: ["VALIDATION_ERROR", "HOSTED_AGENT_OFF", "RATE_LIMITED", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { json } }) => beginHostedSignIn(caller.user, json.way),
});

mount("POST /api/v1/hosted-agent/sign-in/code", {
  summary: "Hand over the sign-in's code",
  description:
    "Handed to the provider's program once and kept nowhere. Half a code answers `HOSTED_CODE_INCOMPLETE`, and the same sign-in still waits; one refused, or too late, `HOSTED_CODE_REFUSED`, and another sign-in begins.",
  errors: [
    "VALIDATION_ERROR",
    "HOSTED_AGENT_OFF",
    "HOSTED_CODE_INCOMPLETE",
    "HOSTED_CODE_REFUSED",
    "RATE_LIMITED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { json } }) => finishHostedSignIn(caller.user, json.code),
});

mount("DELETE /api/v1/hosted-agent", {
  summary: "Unplug the agent",
  description:
    "Its turns stop, the program signs out, its folder is deleted and the links it held are withdrawn. Unplugged already, nothing changes.",
  errors: ["HOSTED_AGENT_OFF", "SERVICE_UNAVAILABLE"],
  handler: ({ caller }) => unplugHosted(caller.user),
});

mount("POST /api/v1/hosted-agent/runs", {
  summary: "Ask the agent",
  description:
    "One turn on a board the caller may change, in the organization named: it goes on with the board's conversation, or, with `brief`, asks what it misses and draws nothing. With `thread`, that remark is handed to it first. Answers once the turn has a place or waits for one; the board's stream says the rest. Why it did not begin is in the answer.",
  errors: [
    "VALIDATION_ERROR",
    "HOSTED_AGENT_OFF",
    "BOARD_NOT_FOUND",
    "FORBIDDEN",
    "THREAD_NOT_FOUND",
    "AGENT_LINK_NOT_YOURS",
    "AGENT_LINK_LIMIT_REACHED",
    "NO_ACTIVE_ORGANIZATION",
    "RATE_LIMITED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { json } }) => runHosted(caller.user, json),
});

mount("DELETE /api/v1/hosted-agent/runs/{id}", {
  summary: "Stop the agent on a board",
  description: "The caller's own turn there, with every program it started. None there, nothing.",
  errors: ["VALIDATION_ERROR", "HOSTED_AGENT_OFF", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param } }) => stopHosted(caller.user, param.id),
});

mount("POST /api/v1/boards/{id}/hosted-run", {
  summary: "Follow the caller's turn on a board",
  description:
    "Server-sent events: `run`, the caller's own conversation there, whole at each change, `null` when there is none; `heartbeat` every 20 seconds. It ends with the turn, or once the caller may no longer change the board.",
  errors: [
    "VALIDATION_ERROR",
    "HOSTED_AGENT_OFF",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "FORBIDDEN",
    "RATE_LIMITED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param }, request }) => followHosted(caller, param.id, request),
});

export { router as hostedRoutes };
