import type { IfMatch } from "./common/revision";
import type { AgentLinkHeld, Auth } from "./modules/auth";

type BetterAuthSession = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;

export type AuthUser = BetterAuthSession["user"];
export type AuthSession = BetterAuthSession["session"];

/**
 * Hono context variables. `user` and `session` are optional because a route
 * without `auth` never sets them. Read them through `requireUser(c)` and
 * `requireSession(c)`, which narrow rather than cast.
 */
export type HonoEnv = {
  Variables: {
    requestId: string;
    user?: AuthUser;
    session?: AuthSession;
    /** Set by the agent door in place of a session, never beside one (`agent-door.md`, §1.5). */
    agent?: AgentLinkHeld;
    /** Memoised by `requireOrganizationId`, so one request resolves membership once. */
    organizationId?: string;
    /** Read by `defineRoute`, for `requireRevision`. */
    ifMatch?: IfMatch;
  };
};
