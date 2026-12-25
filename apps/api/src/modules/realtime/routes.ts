import { reachOf } from "../auth";
import { moduleRoutes } from "../routing";
import { openStream } from "./service";

const { router, mount } = moduleRoutes("realtime");

mount("POST /api/v1/realtime", {
  summary: "Follow what changes in the organization",
  description:
    "Server-sent events, while the caller stays a member of the organization the request names: `ready` once it listens (read everything again: what changed before it is not sent), `heartbeat` every 25 seconds, and `changed`, the actions written, the ids they reached and the boards they are on, never what a row holds, filtered by what the caller's role may read; `boards: null` for any board, `changes: null` for anything of the organization. It ends once the caller's session or membership does, and by itself after about 15 minutes: the client opens another. A sixth stream of one person answers 429, as does one past the 200 of its client address, a server that cannot hold one 503, each with `Retry-After`.",
  errors: ["NO_ACTIVE_ORGANIZATION", "RATE_LIMITED", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, request, clientAddress }) =>
    openStream(
      {
        userId: caller.user.id,
        reach: reachOf(caller),
        grant: caller.grant,
        address: clientAddress,
      },
      // The organization's stream is no agent's (`never`): the role alone decides what it hears.
      {
        signal: request.signal,
        standing: async () => (await request.standing())?.role ?? null,
      },
    ),
});

export { router as realtimeRoutes };
