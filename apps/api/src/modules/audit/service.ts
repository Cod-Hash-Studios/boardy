import type {
  AuditAction,
  AuditJob,
  AuditMetadataByAction,
  AuditTargetType,
  BoardSubject,
  ChangedBoard,
  CursorPage,
} from "@app/types";
import type { AuditEntryDTO } from "@app/types/modules/audit/dto";
import type { ListAuditQuery } from "@app/types/modules/audit/inputs";
import { BY_TIME, decodeCursor, type ListName, pageFrom } from "../../common/cursor";
import { reportError } from "../../common/observability";
import { positionOf } from "../../db/keyset";
import { type Executor, type Grant, type Tx, withTransaction } from "../../db/tenant";
import { announce } from "../realtime";
import { toAuditEntryDTO } from "./mappers";
import { insertAuditRows, listAuditEntries, scrubAuditActor, scrubInvitedAddress } from "./queries";

/*
 * Other modules record through `recordAudit()` in their own transaction and
 * never touch the table. The import registry
 * enforces both, and keeps `recordAuditSafely` to the auth module.
 */

/** An `operator` acts on an organization they are not a member of. */
export type AuditActor =
  | PersonActor
  | AgentActor
  | { kind: "operator"; id: string; label: string }
  | { kind: "job"; job: AuditJob };

/**
 * Never exported, so only `personActor()` can build a `PersonActor` and an
 * impersonated action always names its operator. `doors.test.ts` refuses a
 * cast to it elsewhere.
 */
declare const PERSON: unique symbol;

export type PersonActor = {
  readonly kind: "person";
  readonly id: string;
  readonly label: string;
  readonly impersonatedBy: string | null;
} & { readonly [PERSON]: true };

/** `impersonatedBy` is the session's, as Better Auth's admin plugin writes it. */
export function personActor(
  user: { id: string; name: string; email: string },
  impersonatedBy: string | null | undefined,
): PersonActor {
  const actor = {
    kind: "person",
    id: user.id,
    label: user.name || user.email,
    impersonatedBy: impersonatedBy ?? null,
  } as const;
  return actor as PersonActor;
}

declare const AGENT: unique symbol;

/** A person's agent link acting as them, made by `agentActor()` alone, from the door's caller. */
export type AgentActor = {
  readonly kind: "agent";
  /** The person it acts for. */
  readonly id: string;
  readonly linkId: string;
  /** The link's name when it acted. */
  readonly label: string;
} & { readonly [AGENT]: true };

export function agentActor(link: { id: string; name: string }, personId: string): AgentActor {
  return { kind: "agent", id: personId, linkId: link.id, label: link.name } as AgentActor;
}

/** Required of a change that lives on a board, so no tab reads another board's again for want of it. */
type On<A extends AuditAction> = A extends `${BoardSubject}.${string}`
  ? { boards: readonly ChangedBoard[] | null }
  : { boards?: null };

export type AuditEntry<A extends AuditAction = AuditAction> = Entry<A> & On<A>;

interface Entry<A extends AuditAction> {
  grant: Grant;
  action: A;
  /** `null` for a signed-out visitor or a vendor's callback. */
  actor: AuditActor | null;
  targetType: AuditTargetType;
  /** `null` for an organization-wide change. */
  targetId?: string | null;
  metadata: AuditMetadataByAction[A];
}

function actorColumns(actor: AuditActor | null) {
  const none = {
    actorId: null,
    actorLabel: null,
    actorJob: null,
    impersonatedBy: null,
    actorAgentLinkId: null,
  };
  switch (actor?.kind) {
    case undefined:
      return { ...none, actorKind: null, impersonated: false };
    case "person":
      return {
        ...none,
        actorKind: actor.kind,
        actorId: actor.id,
        actorLabel: actor.label,
        impersonatedBy: actor.impersonatedBy,
        impersonated: actor.impersonatedBy !== null,
      };
    case "operator":
      return {
        ...none,
        actorKind: actor.kind,
        actorId: actor.id,
        actorLabel: actor.label,
        impersonated: false,
      };
    case "job":
      return { ...none, actorKind: actor.kind, actorJob: actor.job, impersonated: false };
    case "agent":
      return {
        ...none,
        actorKind: actor.kind,
        actorId: actor.id,
        actorLabel: actor.label,
        actorAgentLinkId: actor.linkId,
        impersonated: false,
      };
  }
}

/**
 * Throws, so the change and its entry commit together or not at all. Taking
 * a `Tx` keeps the entry off a connection of its own.
 */
export async function recordAudit<A extends AuditAction>(
  entry: AuditEntry<A>,
  tx: Tx,
): Promise<void> {
  await recordAudits([entry], tx);
}

export async function recordAudits(entries: AuditEntry[], tx: Tx): Promise<void> {
  if (entries.length === 0) return;
  await insertAuditRows(
    entries.map((entry) => ({
      grant: entry.grant,
      values: {
        ...actorColumns(entry.actor),
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        metadata: entry.metadata,
      },
    })),
    tx,
  );
  // Every audited write is a change a screen shows, so it is announced after commit.
  announce(
    entries.map((entry) => ({
      grant: entry.grant,
      action: entry.action,
      targetId: entry.targetId ?? null,
      boards: entry.boards ?? null,
    })),
  );
}

/**
 * Never throws. Only for writes already committed, as Better Auth's `after`
 * hooks see them. A separate function, so the name says which guarantee the
 * caller gets.
 */
export async function recordAuditSafely<A extends AuditAction>(
  entry: AuditEntry<A>,
): Promise<void> {
  try {
    await withTransaction((tx) => recordAudit(entry, tx));
  } catch (error) {
    // Not the raw message: a failed insert lists its parameters, an invited address among them.
    reportError("audit entry lost", error, {
      subject: entry.action,
      organizationId: entry.grant.organizationId,
    });
  }
}

/**
 * Keeps the history with an anonymous actor. Must run in the user's
 * `delete.before` hook (`modules/auth/config.ts`): after the delete,
 * `actor_id` is null and the rows cannot be found.
 */
export async function scrubAuditPersonalData(
  person: { id: string; email: string },
  tx?: Executor,
): Promise<number> {
  const asActor = await scrubAuditActor(person.id, tx);
  const asInvitee = await scrubInvitedAddress(person.email, tx);
  return asActor + asInvitee;
}

const LIST: ListName = "GET /api/v1/audit";

export async function listEntries(
  grant: Grant,
  { cursor, limit, action, actorId }: ListAuditQuery,
): Promise<CursorPage<AuditEntryDTO>> {
  const filters = { action, actorId };
  const rows = await listAuditEntries({
    grant,
    action,
    actorId,
    after: decodeCursor(cursor, LIST, filters, BY_TIME),
    take: limit + 1,
  });
  return pageFrom(rows, {
    list: LIST,
    limit,
    filters,
    positionOf: (row) => positionOf(row.keys),
    map: toAuditEntryDTO,
  });
}
