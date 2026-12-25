import { APP_VERSION_HEADER, SESSION_REFRESH_HEADER } from "@app/types";
import type { AgentField } from "@app/types/modules/agents/enums";
import { isPlatformAdmin } from "@app/utils/roles";
import { MINUTE, secondsOf } from "@app/utils/time";
import type { Context, MiddlewareHandler, Next } from "hono";
import { clientAddressOf } from "../../common/client-ip";
import {
  AppError,
  bearerUnauthorized,
  forbidden,
  notFound,
  rateLimited,
  unauthorized,
} from "../../common/errors";
import { answers, documented } from "../../common/openapi";
import { pingDb } from "../../db/client";
import type { HonoEnv } from "../../types";
import { consumeThrottle } from "../rate-limit";
import { recordActivity } from "../stats";
import { type AgentDoor, spendAgentBudget } from "./agent";
import { auth as betterAuth } from "./instance";
import { recordSecurityEvent } from "./platform-events";
import { bannedNow } from "./policies";
import { carriesSessionCookie } from "./session-cookie";
import { refusalOf, SESSION_REFUSALS } from "./standing";

/**
 * Forwards the refreshed cookie, without which the session window never rolls.
 * Only a found session sends cookies back. For an unknown one Better Auth clears the cookie,
 * and the request may carry a stale cookie, so relaying that would erase the browser's live session.
 */
async function resolveSession(c: Context<HonoEnv>) {
  const { headers, response } = await betterAuth.api.getSession({
    headers: c.req.raw.headers,
    returnHeaders: true,
    ...(c.req.header(SESSION_REFRESH_HEADER) === "off" ? { query: { disableRefresh: true } } : {}),
  });
  if (!response) return null;
  for (const cookie of headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
  return response;
}

/**
 * Tells "no session" from "no database". With a cookie presented, a database probe turns an outage into a 503.
 * A 401 would send the web to a sign-in that needs the same database.
 * A test of the outage needs a really signed cookie: an unsigned one is refused before any read.
 */
async function resolveSessionOrRefuse(c: Context<HonoEnv>) {
  const presented = carriesSessionCookie(c.req.raw.headers);
  try {
    const session = await resolveSession(c);
    if (session) return session;
  } catch (error) {
    // Only the store's failure is translated. Anything else is our fault and keeps its stack.
    if (presented && !(await pingDb())) {
      throw new AppError("Session store unavailable", "SERVICE_UNAVAILABLE");
    }
    throw error;
  }
  if (presented && !(await pingDb())) {
    throw new AppError("Session store unavailable", "SERVICE_UNAVAILABLE");
  }
  return null;
}

/**
 * A per-account write ceiling on `/api/v1/*`, inside `auth` so a new module cannot forget it.
 * Keyed on the account, not the IP. A bulk endpoint should get its own limit rather than lower this one.
 */
const WRITE_LIMIT = 120;
const WRITE_WINDOW_SECONDS = secondsOf(MINUTE);
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * An agent link's token, the scheme in any case, one space, nothing else. Any other `Authorization` on `/api/v1` is refused, never
 * read as a session.
 */
const AGENT_TOKEN = /^[Bb][Ee][Aa][Rr][Ee][Rr] (cb_[A-Za-z0-9_-]{43})$/;

const holdsAuthorization = (c: Context<HonoEnv>) => c.req.raw.headers.has("authorization");

/** Authenticates every person's route and documents its refusals on each operation that mounts it. */
export const auth = documented(
  async (c: Context<HonoEnv>, next: Next) => {
    if (holdsAuthorization(c))
      throw bearerUnauthorized("This operation is not open to agent links");
    await authenticate(c, next);
  },
  answers([...SESSION_REFUSALS, "SERVICE_UNAVAILABLE"], ["RATE_LIMITED"]),
);

/**
 * Authenticates an organization's route: a session, or an agent link's bearer through `door`,
 * which `routing` hands it (`AGENT_DOOR`). `field` is the entry's `agent`: absent or `never`
 * refuses every bearer as one the door does not know, so a closed route says nothing to a link.
 */
export function authFor(
  field: AgentField | undefined,
  door: () => AgentDoor,
): MiddlewareHandler<HonoEnv> {
  return documented(
    async (c: Context<HonoEnv>, next: Next) => {
      if (holdsAuthorization(c)) await admitBearer(c, next, field, door());
      else await authenticate(c, next);
    },
    answers(
      [...SESSION_REFUSALS, "SERVICE_UNAVAILABLE", "AGENT_LINK_REVOKED", "FORBIDDEN"],
      ["RATE_LIMITED"],
    ),
  );
}

/**
 * The door, then the entry's field, then the link's budget (§2.3). Every call reads the link, its
 * person's ban and membership, so a link withdrawn, narrowed or of a former member is refused on
 * its next call. Never a session, no day of use counted, no person's budget spent.
 */
async function admitBearer(
  c: Context<HonoEnv>,
  next: Next,
  field: AgentField | undefined,
  door: AgentDoor,
) {
  const token = AGENT_TOKEN.exec(c.req.header("authorization") ?? "")?.[1];
  if (!token) throw bearerUnauthorized("Authorization holds an agent link's token: Bearer cb_…");
  if (carriesSessionCookie(c.req.raw.headers))
    throw bearerUnauthorized("One identity per call: an agent link's token or a session, not both");
  const resolved = await door.resolve(token, new Date());
  if ("refused" in resolved) {
    if (resolved.refused === "revoked")
      throw bearerUnauthorized("This agent link was withdrawn", "AGENT_LINK_REVOKED");
    if (resolved.refused === "not-member")
      throw forbidden("The link's person is not a member of its organization");
    throw bearerUnauthorized("Unknown agent link");
  }
  if (bannedNow(resolved.user)) throw forbidden("Account suspended", "ACCOUNT_BANNED");
  if (!field || field === "never")
    throw bearerUnauthorized("This operation is not open to agent links");
  if (!READ_METHODS.has(c.req.method))
    await spendAgentBudget(resolved.link.id, resolved.link.organizationId);
  c.set("user", resolved.user);
  c.set("agent", resolved.link);
  await next();
}

async function authenticate(c: Context<HonoEnv>, next: Next) {
  const session = await resolveSessionOrRefuse(c);
  if (!session) throw unauthorized();
  const event = (name: "auth.refused" | "auth.throttled", code: string) =>
    recordSecurityEvent(name, {
      userId: session.user.id,
      clientAddress: clientAddressOf(c.req.raw.headers),
      path: c.req.path,
      code,
    });
  const refusal = await refusalOf(session);
  if (refusal) {
    event("auth.refused", refusal.code);
    throw refusal.code === "ACCOUNT_BANNED"
      ? forbidden(refusal.message, refusal.code)
      : unauthorized(refusal.message);
  }

  c.set("user", session.user);
  c.set("session", session.session);

  // Never counted for an operator acting as the person. Only the mobile client sends the version header.
  if (!session.session.impersonatedBy)
    await recordActivity(session.user.id, c.req.header(APP_VERSION_HEADER) ? "mobile" : "web");

  if (!READ_METHODS.has(c.req.method)) {
    const budget = await consumeThrottle(`write:${session.user.id}`, {
      policy: "writes",
      limit: WRITE_LIMIT,
      windowSeconds: WRITE_WINDOW_SECONDS,
    });
    if (!budget.allowed) {
      event("auth.throttled", "RATE_LIMITED");
      throw rateLimited("Too many writes", budget.throttled);
    }
  }

  await next();
}

/**
 * Replaces `auth` on `forPlatformAdmin()` operations. Anyone but a platform admin acting as
 * themselves gets a plain 404, so the answer reveals nothing of their standing.
 */
export const platformAdmin = documented(
  admitPlatformAdmin,
  answers(["NOT_FOUND", "SERVICE_UNAVAILABLE"]),
);

async function admitPlatformAdmin(c: Context<HonoEnv>, next: Next) {
  if (holdsAuthorization(c)) throw notFound();
  const session = await resolveSessionOrRefuse(c);
  if (!session) throw notFound();
  const refusal = await refusalOf(session);
  if (refusal) {
    recordSecurityEvent("auth.refused", {
      userId: session.user.id,
      clientAddress: clientAddressOf(c.req.raw.headers),
      path: c.req.path,
      code: refusal.code,
    });
    throw notFound();
  }
  if (session.session.impersonatedBy || !isPlatformAdmin(session.user.role)) throw notFound();
  c.set("user", session.user);
  c.set("session", session.session);
  await next();
}
