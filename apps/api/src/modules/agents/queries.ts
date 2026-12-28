import type { AgentCapability, AgentLinkKind } from "@app/types/modules/agents/enums";
import { and, count, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../db/batch";
import { oldestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { bumpRevision } from "../../db/revision";
import { member, user } from "../../db/schema/auth";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../db/tenant";
import { agentGrants, agentLinkScope, agentLinks } from "./schema";

declare module "../../db/tenant" {
  interface GrantReasons {
    "agent-link-token": "the agent door found a link by its token's hash in a live organization, which it names";
    "agent-link-room": "a bearer's room names its link by the id the door read when it opened, in the organization it opened in";
    "agent-grant-code": "the token exchange found a grant by its code's hash in a live organization, which it names";
  }
  interface TenantLookupReasons {
    "agent-link-token": "an agent's bearer names its link by the SHA-256 of its token, the agent door's lookup";
    "agent-grant-code": "a connector's client names its grant by the SHA-256 of its one-time code, the token exchange's lookup";
  }
  interface CrossTenantReasons {
    "agent-grant-retention": {
      kind: "retention";
      why: "db:cleanup deletes the connector codes nobody exchanged in time and withdraws the links made for them, in every organization";
    };
  }
}

const LINK_HELD = {
  id: agentLinks.id,
  organizationId: agentLinks.organizationId,
  name: agentLinks.name,
  memberId: agentLinks.memberId,
  capabilities: agentLinks.capabilities,
  whole: agentLinks.whole,
  revokedAt: agentLinks.revokedAt,
  person: user,
  currentMemberId: member.id,
};

/**
 * The door's read, each call: the link by its secret's hash in a
 * live organization, its person, and the person's current membership of that organization.
 */
export async function linkBySecretHash(secretHash: string, tx: Executor = executor()) {
  const row = await oneOrNull(
    tx
      .select(LINK_HELD)
      .from(agentLinks)
      .innerJoin(user, eq(user.id, agentLinks.userId))
      .leftJoin(
        member,
        and(
          eq(member.userId, agentLinks.userId),
          eq(member.organizationId, agentLinks.organizationId),
        ),
      )
      .where(tenantFrom("agent-link-token", agentLinks, eq(agentLinks.secretHash, secretHash)))
      .limit(1),
  );
  return row && { ...row, grant: grantAccess(row.organizationId, "agent-link-token") };
}

/** The same read by the link's id, in the organization its room opened in (§5). */
export async function linkById(organizationId: string, id: string, tx: Executor = executor()) {
  const grant = grantAccess(organizationId, "agent-link-room");
  const row = await oneOrNull(
    tx
      .select(LINK_HELD)
      .from(agentLinks)
      .innerJoin(user, eq(user.id, agentLinks.userId))
      .leftJoin(
        member,
        and(
          eq(member.userId, agentLinks.userId),
          eq(member.organizationId, agentLinks.organizationId),
        ),
      )
      .where(scoped(agentLinks, grant, eq(agentLinks.id, id)))
      .limit(1),
  );
  return row && { ...row, grant };
}

export interface ScopeRow {
  agentLinkId: string;
  projectId: string;
  boardId: string | null;
}

export async function scopesOf(
  grant: Grant,
  linkIds: readonly string[],
  tx: Executor = executor(),
): Promise<ScopeRow[]> {
  if (linkIds.length === 0) return [];
  return tx
    .select({
      agentLinkId: agentLinkScope.agentLinkId,
      projectId: agentLinkScope.projectId,
      boardId: agentLinkScope.boardId,
    })
    .from(agentLinkScope)
    .where(scoped(agentLinkScope, grant, inArray(agentLinkScope.agentLinkId, [...linkIds])));
}

/** At most once a minute, and outside `revision`, so use never breaks an `If-Match`. */
export async function markUsed(grant: Grant, id: string, tx: Executor = executor()): Promise<void> {
  await tx
    .update(agentLinks)
    .set({ lastUsedAt: sql`now()` })
    .where(
      scoped(
        agentLinks,
        grant,
        eq(agentLinks.id, id),
        or(
          isNull(agentLinks.lastUsedAt),
          lt(agentLinks.lastUsedAt, sql`now() - interval '1 minute'`),
        ),
      ),
    );
}

const LINK_COLUMNS = {
  id: agentLinks.id,
  userId: agentLinks.userId,
  kind: agentLinks.kind,
  name: agentLinks.name,
  capabilities: agentLinks.capabilities,
  whole: agentLinks.whole,
  lastUsedAt: agentLinks.lastUsedAt,
  createdAt: agentLinks.createdAt,
  revision: agentLinks.revision,
  personName: user.name,
  personEmail: user.email,
};

export type LinkRow = {
  id: string;
  userId: string;
  kind: AgentLinkKind;
  name: string;
  capabilities: AgentCapability[];
  whole: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
  revision: number;
  personName: string;
  personEmail: string;
};

/** The live links of the organization, or of one person, oldest first. */
export async function liveLinks(
  grant: Grant,
  userId: string | null,
  tx: Executor = executor(),
): Promise<LinkRow[]> {
  return tx
    .select(LINK_COLUMNS)
    .from(agentLinks)
    .innerJoin(user, eq(user.id, agentLinks.userId))
    .where(
      scoped(
        agentLinks,
        grant,
        isNull(agentLinks.revokedAt),
        userId === null ? undefined : eq(agentLinks.userId, userId),
      ),
    )
    .orderBy(...oldestFirst(agentLinks.createdAt, agentLinks.id));
}

export async function liveLink(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<LinkRow | null> {
  return oneOrNull(
    tx
      .select(LINK_COLUMNS)
      .from(agentLinks)
      .innerJoin(user, eq(user.id, agentLinks.userId))
      .where(scoped(agentLinks, grant, eq(agentLinks.id, id), isNull(agentLinks.revokedAt)))
      .limit(1),
  );
}

/** A live link held for its change; `null` once withdrawn. */
export async function lockLink(grant: Grant, id: string, tx: Executor) {
  return oneOrNull(
    locked(
      agentLinks,
      tx
        .select({
          id: agentLinks.id,
          userId: agentLinks.userId,
          name: agentLinks.name,
          revision: agentLinks.revision,
        })
        .from(agentLinks)
        .where(scoped(agentLinks, grant, eq(agentLinks.id, id), isNull(agentLinks.revokedAt)))
        .limit(1),
    ),
  );
}

/**
 * Serialises a person's link creations in one organization to its commit, so two made at once on
 * the last place never both see it free (`AGENT_LINK_LIMITS.perPerson`).
 */
export async function holdPersonsLinks(grant: Grant, userId: string, tx: Executor): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`agent-links|${grant.organizationId}|${userId}`}, 0))`,
  );
}

export async function countLiveLinks(grant: Grant, userId: string, tx: Executor): Promise<number> {
  const row = await one(
    tx
      .select({ held: count() })
      .from(agentLinks)
      .where(
        scoped(agentLinks, grant, eq(agentLinks.userId, userId), isNull(agentLinks.revokedAt)),
      ),
    "a count answers a row",
  );
  return row.held;
}

/** A person's live links under a membership they still hold, held for a change: their ids and prints. */
export async function lockOwnPrints(
  grant: Grant,
  userId: string,
  tx: Executor,
): Promise<{ id: string; secretHash: string }[]> {
  return locked(
    agentLinks,
    tx
      .select({ id: agentLinks.id, secretHash: agentLinks.secretHash })
      .from(agentLinks)
      .where(
        scoped(
          agentLinks,
          grant,
          eq(agentLinks.userId, userId),
          isNotNull(agentLinks.memberId),
          isNull(agentLinks.revokedAt),
        ),
      )
      .orderBy(agentLinks.id),
  );
}

/** The person's current membership of the organization, which the link is bound to. */
export async function currentMemberId(
  grant: Grant,
  userId: string,
  tx: Executor = executor(),
): Promise<string | null> {
  const row = await oneOrNull(
    tx
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, userId), eq(member.organizationId, grant.organizationId)))
      .limit(1),
  );
  return row?.id ?? null;
}

export async function insertLink(
  grant: Grant,
  values: {
    id: string;
    userId: string;
    memberId: string;
    kind: AgentLinkKind;
    name: string;
    secretHash: string;
    capabilities: AgentCapability[];
    whole: boolean;
  },
  tx: Executor,
): Promise<string> {
  const row = await one(
    tx.insert(agentLinks).values(scopedValues(grant, values)).returning({ id: agentLinks.id }),
    "an insert answers its row",
  );
  return row.id;
}

export async function replaceScope(
  grant: Grant,
  linkId: string,
  entries: readonly { projectId: string; boardId: string | null }[],
  tx: Executor,
): Promise<void> {
  await tx
    .delete(agentLinkScope)
    .where(scoped(agentLinkScope, grant, eq(agentLinkScope.agentLinkId, linkId)));
  if (entries.length === 0) return;
  await tx
    .insert(agentLinkScope)
    .values(entries.map((entry) => scopedValues(grant, { agentLinkId: linkId, ...entry })));
}

export async function updateLink(
  grant: Grant,
  id: string,
  set: { name?: string; capabilities?: AgentCapability[]; whole?: boolean },
  tx: Executor,
): Promise<void> {
  await tx
    .update(agentLinks)
    .set({ ...set, revision: bumpRevision(agentLinks.revision) })
    .where(scoped(agentLinks, grant, eq(agentLinks.id, id)));
}

export async function revokeLink(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx
    .update(agentLinks)
    .set({ revokedAt: sql`now()`, revision: bumpRevision(agentLinks.revision) })
    .where(scoped(agentLinks, grant, eq(agentLinks.id, id)));
}

/** A live link of this person, by its id: what a thread is handed to (CMT-04). */
export async function ownLiveLink(
  grant: Grant,
  userId: string,
  id: string,
  tx: Executor = executor(),
): Promise<{ id: string; name: string } | null> {
  return oneOrNull(
    tx
      .select({ id: agentLinks.id, name: agentLinks.name })
      .from(agentLinks)
      .where(
        scoped(
          agentLinks,
          grant,
          eq(agentLinks.id, id),
          eq(agentLinks.userId, userId),
          isNull(agentLinks.revokedAt),
        ),
      )
      .limit(1),
  );
}

/** The links named, withdrawn ones included, each by its id: a remark keeps its writer's name. */
export async function linkNames(
  grant: Grant,
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: agentLinks.id, name: agentLinks.name })
    .from(agentLinks)
    .where(scoped(agentLinks, grant, inArray(agentLinks.id, [...ids])));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * The live links opened on some of these projects or on boards of them, a row for each, or on their
 * person's whole account, its project then `null`: each with the membership it was made under, gone
 * with who left.
 */
export async function linksOpenOn(
  grant: Grant,
  projectIds: readonly string[],
  tx: Executor = executor(),
): Promise<{ id: string; memberId: string; projectId: string | null; boardId: string | null }[]> {
  if (projectIds.length === 0) return [];
  return tx
    .select({
      id: agentLinks.id,
      memberId: member.id,
      projectId: agentLinkScope.projectId,
      boardId: agentLinkScope.boardId,
    })
    .from(agentLinks)
    .innerJoin(member, eq(member.id, agentLinks.memberId))
    .leftJoin(
      agentLinkScope,
      and(
        eq(agentLinkScope.organizationId, agentLinks.organizationId),
        eq(agentLinkScope.agentLinkId, agentLinks.id),
        inArray(agentLinkScope.projectId, projectIds),
      ),
    )
    .where(
      scoped(
        agentLinks,
        grant,
        isNull(agentLinks.revokedAt),
        or(agentLinks.whole, isNotNull(agentLinkScope.projectId)),
      ),
    );
}

/** The live links a person holds: whose queues are theirs. */
export async function liveLinkIdsOf(
  grant: Grant,
  userId: string,
  tx: Executor = executor(),
): Promise<string[]> {
  const rows = await tx
    .select({ id: agentLinks.id })
    .from(agentLinks)
    .where(scoped(agentLinks, grant, eq(agentLinks.userId, userId), isNull(agentLinks.revokedAt)));
  return rows.map((row) => row.id);
}

// A connector's code (AGT-03)

export interface GrantRow {
  agentLinkId: string;
  clientHash: string;
  redirectUri: string;
  codeChallenge: string;
  expiresAt: Date;
}

export async function insertGrant(
  grant: Grant,
  values: GrantRow & { codeHash: string },
  tx: Executor,
): Promise<void> {
  await tx.insert(agentGrants).values(scopedValues(grant, values));
}

/** The organization a code's grant is of, found by the code's hash: the exchange's first read. */
export async function grantOfCode(codeHash: string): Promise<Grant | null> {
  const row = await oneOrNull(
    executor()
      .select({ organizationId: agentGrants.organizationId })
      .from(agentGrants)
      .where(tenantFrom("agent-grant-code", agentGrants, eq(agentGrants.codeHash, codeHash)))
      .limit(1),
  );
  return row && grantAccess(row.organizationId, "agent-grant-code");
}

/** The grant taken, once: one delete answers its row to one exchange alone, whatever else asks. */
export async function takeGrant(
  grant: Grant,
  codeHash: string,
  tx: Executor,
): Promise<GrantRow | null> {
  return oneOrNull(
    tx
      .delete(agentGrants)
      .where(scoped(agentGrants, grant, eq(agentGrants.codeHash, codeHash)))
      .returning({
        agentLinkId: agentGrants.agentLinkId,
        clientHash: agentGrants.clientHash,
        redirectUri: agentGrants.redirectUri,
        codeChallenge: agentGrants.codeChallenge,
        expiresAt: agentGrants.expiresAt,
      }),
  );
}

/**
 * The codes nobody exchanged in time: each one's link withdrawn, since nobody holds its token,
 * then the code deleted.
 */
export function sweepGrants(options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  const lapsed = () =>
    tx
      .select({ codeHash: agentGrants.codeHash })
      .from(agentGrants)
      .where(lt(agentGrants.expiresAt, sql`now()`))
      .limit(batchSize);
  return drain({
    label: "sweepGrants",
    consumes: true,
    batchSize,
    page: async () => {
      await tx
        .update(agentLinks)
        .set({ revokedAt: sql`now()`, revision: bumpRevision(agentLinks.revision) })
        .where(
          crossTenant(
            "agent-grant-retention",
            isNull(agentLinks.revokedAt),
            inArray(
              agentLinks.id,
              tx
                .select({ id: agentGrants.agentLinkId })
                .from(agentGrants)
                .where(inArray(agentGrants.codeHash, lapsed())),
            ),
          ),
        );
      return tx
        .delete(agentGrants)
        .where(crossTenant("agent-grant-retention", inArray(agentGrants.codeHash, lapsed())))
        .returning({ codeHash: agentGrants.codeHash });
    },
  }).then(rowsRead);
}
