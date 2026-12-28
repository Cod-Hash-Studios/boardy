import {
  API_ROUTES,
  isUuid,
  ORGANIZATION_HEADER,
  type OrganizationAct,
  type RouteEntry,
} from "@app/types";
import type { AgentCapability } from "@app/types/modules/agents/enums";
import { may } from "@app/utils/permissions";
import type { Context } from "hono";
import { forbidden, unauthorized } from "../../common/errors";
import { type AgentScope, callerReach, type Reach } from "../../common/reach";
import { routeKeyOf } from "../../common/respond";
import { type Grant, grantAccess } from "../../db/tenant";
import type { AuthSession, AuthUser, HonoEnv } from "../../types";
import { type AgentActor, agentActor, type PersonActor, personActor } from "../audit";
import { memberRole } from "../organizations";
import type { AgentDoor, AgentIdentity } from "./agent";
import { bannedNow } from "./policies";
import { heldSession } from "./queries";

// These throw rather than return `undefined`: a handler mounted without `auth` answers a 401, not a TypeError.

export function requireUser(c: Context<HonoEnv>): AuthUser {
  const user = c.get("user");
  if (!user) throw unauthorized();
  return user;
}

export function requireSession(c: Context<HonoEnv>): AuthSession {
  const session = c.get("session");
  if (!session) throw unauthorized();
  return session;
}

/**
 * Throws unless the route is declared `organization` in `API_ROUTES`.
 * The isolation test reads that declaration, so an undeclared route would escape it.
 */
function declaredInOrganization(c: Context<HonoEnv>): void {
  const key = routeKeyOf(c);
  const tenancy = (API_ROUTES as Record<string, RouteEntry | undefined>)[key]?.tenancy;
  if (tenancy !== "organization") {
    throw new Error(
      `${key} resolves the caller's organization, but API_ROUTES declares it ${tenancy ?? "nowhere"}: declare it inOrganization()`,
    );
  }
}

/**
 * The organization the request acts in, as `organizationNamed()` says, once the caller's membership
 * of it is read from `member`, never from the session: a removed member's sessions and tabs still
 * name the organization. Cached for the rest of the request.
 */
export async function requireOrganizationId(c: Context<HonoEnv>): Promise<string> {
  return (await membershipOf(c)).organizationId;
}

const memberships = new WeakMap<Context<HonoEnv>, { organizationId: string; role: string }>();

/**
 * An agent's organization is its link's. A person's is the one their request names, so two tabs work
 * on two organizations at once (decision 0039), else the session's. A name that is no id is a
 * refusal, never the session's: acting elsewhere than asked is the one mistake no answer shows.
 */
function organizationNamed(c: Context<HonoEnv>): string | null {
  const link = c.get("agent");
  if (link) return link.organizationId;
  const named = c.req.header(ORGANIZATION_HEADER);
  if (named === undefined) return requireSession(c).activeOrganizationId ?? null;
  if (!isUuid(named)) throw notAMember();
  return named.toLowerCase();
}

/** One refusal, whether the organization is another's, deleted, left, or never was. */
const notAMember = () => forbidden("Not a member of this organization", "NO_ACTIVE_ORGANIZATION");

async function membershipOf(
  c: Context<HonoEnv>,
): Promise<{ organizationId: string; role: string }> {
  const cached = memberships.get(c);
  if (cached) return cached;
  declaredInOrganization(c);
  const user = requireUser(c);
  const organizationId = organizationNamed(c);
  if (!organizationId) {
    throw forbidden("Choose an organization first", "NO_ACTIVE_ORGANIZATION");
  }

  const role = await memberRole(user.id, organizationId);
  if (role === null) throw notAMember();

  const membership = { organizationId, role };
  memberships.set(c, membership);
  c.set("organizationId", organizationId);
  return membership;
}

/** What an agent's caller carries beyond its person's: `null` on a person's caller. */
export interface CallerAgent {
  readonly linkId: string;
  /** The link's name, as its person wrote it: a pass's version is named by it (AGT-09). */
  readonly name: string;
  readonly capabilities: readonly AgentCapability[];
  readonly scope: AgentScope;
}

/** A service takes this rather than the Hono context, so it runs the same from a handler, a job or a test. */
export type Caller = {
  readonly user: AuthUser;
  readonly grant: Grant;
  readonly actor: PersonActor | AgentActor;
  readonly agent: CallerAgent | null;
} & { readonly [AUTHENTICATED]: true };

/**
 * The caller's reach: an agent's narrowed by its link's scope (`common/reach.ts`), or by `scope`,
 * that link's scope read again since the request (a room's heartbeat). A person's is never narrowed.
 */
export function reachOf(caller: Caller, scope?: AgentScope | null): Reach {
  const narrowed = caller.agent ? (scope ?? caller.agent.scope) : null;
  // A link on its person's whole account reaches what they reach, no more and no less.
  return callerReach(caller.user.id, narrowed?.whole ? null : narrowed);
}

/**
 * The reach of the person behind a person's own operation (`ofPerson`), which no agent link calls:
 * their whole one, never narrowed.
 */
export function reachOfPerson(user: { id: string }): Reach {
  return callerReach(user.id, null);
}

/**
 * Never exported, so only this file can make a `Caller` and a service can trust it.
 * Nothing else asserts a value to it.
 */
declare const AUTHENTICATED: unique symbol;

declare module "../../db/tenant" {
  interface GrantReasons {
    member: "requireCaller() read the caller's membership of the organization in member, this request";
    "agent-link": "the agent door read the link, its person's membership of the link's organization in member and its member id, this request";
    "better-auth-change": "Better Auth committed a change to a row of the organization it names, which its audit entry is logged for (audit-hook.ts)";
    "better-auth-inviter": "isOrganizationMember() confirmed the inviter belongs to the organization Better Auth invites into (config.ts)";
    "member-own": "callerOfPerson() read the person's membership of the organization in member, this request";
    "member-elsewhere": "callerIn() read the caller's membership of the other organization in member, this request";
  }
}

/**
 * The caller in another organization they belong to, for an act that reads one of their
 * organizations and writes another (a board copied, BRD-47); `null` when they do not belong to it.
 * What they may do there is judged there, by their role and their shares, as on any request made
 * in it. An agent link is of one organization and acts in no other.
 */
export async function callerIn(caller: Caller, organizationId: string): Promise<Caller | null> {
  if (organizationId === caller.grant.organizationId) return caller;
  if (caller.agent) return null;
  if ((await memberRole(caller.user.id, organizationId)) === null) return null;
  const elsewhere = {
    user: caller.user,
    grant: grantAccess(organizationId, "member-elsewhere"),
    actor: caller.actor,
    agent: null,
  };
  return elsewhere as Caller;
}

/**
 * The caller behind a person's own operation (`ofPerson`) that goes on in one of their organizations
 * (`start`, which makes theirs); `null` when they do not belong to it. Neither an agent link nor an
 * impersonation reaches such a write.
 */
export async function callerOfPerson(
  user: AuthUser,
  organizationId: string,
): Promise<Caller | null> {
  if ((await memberRole(user.id, organizationId)) === null) return null;
  const caller = {
    user,
    grant: grantAccess(organizationId, "member-own"),
    actor: personActor(user, null),
    agent: null,
  };
  return caller as Caller;
}

/** An agent's caller, from its link as the door read it for this call. */
function agentCaller({ user, link }: AgentIdentity, organizationId: string): Caller {
  const caller = {
    user,
    grant: grantAccess(organizationId, "agent-link"),
    actor: agentActor(link, user.id),
    agent: {
      linkId: link.id,
      name: link.name,
      capabilities: link.capabilities,
      scope: link.scope,
    },
  };
  return caller as Caller;
}

export async function requireCaller(c: Context<HonoEnv>): Promise<Caller> {
  const organizationId = await requireOrganizationId(c);
  const user = requireUser(c);
  const link = c.get("agent");
  if (link) {
    return agentCaller({ user, link }, organizationId);
  }
  const session = requireSession(c);
  const caller = {
    user,
    grant: grantAccess(organizationId, "member"),
    actor: personActor(user, session.impersonatedBy),
    agent: null,
  };
  return caller as Caller;
}

/** The role is read from `member`, since a role change there leaves sessions untouched. */
export async function requirePermission(
  c: Context<HonoEnv>,
  act: OrganizationAct,
): Promise<{ organizationId: string; role: string }> {
  const membership = await membershipOf(c);
  if (!may(act, membership.role)) throw forbidden("Insufficient role in the organization");
  return membership;
}

/**
 * The person's role in the organization while the session is unexpired and they are a member of it,
 * whichever organization the session itself holds: a stream is its tab's, and another tab's switch
 * is none of its business. A long-lived stream re-reads it on each heartbeat rather than trusting its request.
 * A ban or an ended impersonation deletes the session, so the stream sees it.
 */
export async function standingOf(
  sessionId: string,
  userId: string,
  organizationId: string,
): Promise<string | null> {
  const held = await heldSession(sessionId, new Date());
  if (held?.userId !== userId) return null;
  return memberRole(userId, organizationId);
}

/** What a long-lived stream re-reads each heartbeat: the role, and an agent's scope as it stands. */
export interface Standing {
  role: string;
  /** `null` for a person; a link's scope read now, so a narrowed one narrows the room's access. */
  scope: AgentScope | null;
}

/**
 * A link as it stands now: live and of its person's current
 * membership, as the door reads it; its person not banned, the door's rule, since a ban deletes
 * sessions and touches no link; and the person's role. `null` once any is gone. The one judgment of
 * a link outside a request it signs: a room's heartbeat and a file sent to a signed address.
 */
async function linkStanding(
  door: AgentDoor,
  linkId: string,
  organizationId: string,
): Promise<(AgentIdentity & { role: string }) | null> {
  const held = await door.standing(linkId, organizationId);
  if ("refused" in held || bannedNow(held.user)) return null;
  const role = await memberRole(held.user.id, organizationId);
  return role === null ? null : { ...held, role };
}

/** A bearer's standing: its link's, while that link is this person's. */
export async function agentStandingOf(
  door: AgentDoor,
  linkId: string,
  userId: string,
  organizationId: string,
): Promise<Standing | null> {
  const held = await linkStanding(door, linkId, organizationId);
  return held?.user.id === userId ? { role: held.role, scope: held.link.scope } : null;
}

/**
 * The caller behind an address a link asked for and signed since: made as its request's is, from the
 * link read now, its scope and capabilities included. `null` once the link no longer stands. The
 * address gives the ids alone: whoever calls this checked its signature.
 */
export async function callerOfLink(
  door: AgentDoor,
  linkId: string,
  organizationId: string,
): Promise<Caller | null> {
  const held = await linkStanding(door, linkId, organizationId);
  return held && agentCaller(held, organizationId);
}
