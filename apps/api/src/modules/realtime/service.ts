import {
  AUDIT_SUBJECT_READERS,
  type ChangedBoard,
  type OrganizationAct,
  type RealtimeChange,
  type RealtimeEvent,
  subjectOf,
} from "@app/types";
import { may } from "@app/utils/permissions";
import type { ClientAddress } from "../../common/client-ip";
import { forbidden } from "../../common/errors";
import type { Reach } from "../../common/reach";
import { type Grant, gatheredAfterCommit } from "../../db/tenant";
import { realtimeAudienceHook } from "./audience";
import { channelOf } from "./channel";
import { currentHub, type HubStream } from "./hub";
import { notifyOrganization } from "./queries";

/*
 * Each audited write is announced after commit on its organization's channel.
 * Every stream there hears it, filtered by its caller's role.
 */

export interface Announced {
  grant: Grant;
  action: string;
  targetId?: string | null;
  /** The boards it reached; `null` for any of the organization's. */
  boards: readonly ChangedBoard[] | null;
}

/** Under Postgres's 8000-byte limit on a notify payload. */
export const PAYLOAD_BOUND_BYTES = 7000;

/** The key of this module's gathering in each transaction (`gatheredAfterCommit()`). */
const ANNOUNCED = {};

/** What a transaction did by one action: `boards`, by id, each its project's. */
interface Reached {
  ids: Set<string>;
  boards: Map<string, string> | null;
}

type Gathered = Map<string, { grant: Grant; actions: Map<string, Reached> }>;

/**
 * One notify per organization per transaction, however many calls, and
 * nothing after a rollback. `recordAudits()` calls it, so only a write with
 * no audit entry calls it directly.
 */
export function announce(changes: readonly Announced[]): void {
  if (changes.length === 0) return;
  const gathered = gatheredAfterCommit<Gathered>(ANNOUNCED, () => new Map(), send);
  for (const change of changes) {
    const key = change.grant.organizationId;
    let organization = gathered.get(key);
    if (!organization) {
      organization = { grant: change.grant, actions: new Map() };
      gathered.set(key, organization);
    }
    let reached = organization.actions.get(change.action);
    if (!reached) {
      reached = { ids: new Set(), boards: new Map() };
      organization.actions.set(change.action, reached);
    }
    if (change.targetId) reached.ids.add(change.targetId);
    if (!change.boards) reached.boards = null;
    for (const { id, projectId } of change.boards ?? []) reached.boards?.set(id, projectId);
  }
}

async function send(gathered: Gathered): Promise<void> {
  for (const { grant, actions } of gathered.values())
    await notifyOrganization(grant, payloadOf(actions));
}

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** On the channel, the boards go by project, so a sheet's change names all of its project's. */
type Sent = [
  action: string,
  ids: string[] | null,
  boards?: [projectId: string, ids: string[]][] | null,
];

function byProject(boards: Map<string, string>): [projectId: string, ids: string[]][] {
  const projects = new Map<string, string[]>();
  for (const [id, projectId] of boards) {
    const held = projects.get(projectId);
    if (held) held.push(id);
    else projects.set(projectId, [id]);
  }
  return [...projects];
}

/**
 * Degrades to fit the bound: first drops the ids (every target of the
 * action), then its boards, then the actions too (anything in the organization).
 */
export function payloadOf(actions: Map<string, Reached>): string {
  const all = [...actions];
  const boardsOf = ({ boards }: Reached) => boards && byProject(boards);
  const said: Sent[][] = [
    all.map(([action, reached]) => [action, [...reached.ids], boardsOf(reached)]),
    all.map(([action, reached]) => [action, null, boardsOf(reached)]),
    all.map(([action]) => [action, null, null]),
  ];
  const fits = said
    .map((c) => JSON.stringify({ c }))
    .find((text) => bytes(text) <= PAYLOAD_BOUND_BYTES);
  return fits ?? JSON.stringify({ c: null });
}

/** An instance of the build before sends no boards: any of the organization's. */
function changesOf(payload: string): RealtimeChange[] | null {
  const { c } = JSON.parse(payload) as { c: Sent[] | null };
  if (c === null) return null;
  return c.map(([action, ids, boards]) => ({
    action,
    ids,
    boards: boards?.flatMap(([projectId, held]) => held.map((id) => ({ id, projectId }))) ?? null,
  }));
}

/** A subject the map does not name falls back to the audit log's reader. */
function readerOf(action: string): OrganizationAct | null {
  const readers: Record<string, OrganizationAct | null> = AUDIT_SUBJECT_READERS;
  const subject = subjectOf(action);
  return subject in readers ? (readers[subject] ?? null) : "readAuditLog";
}

/** `undefined` when the role may see none of it. */
export function visibleTo(
  role: string,
  changes: RealtimeChange[] | null,
): RealtimeChange[] | null | undefined {
  if (changes === null) return null;
  const kept = changes.filter((change) => {
    const act = readerOf(change.action);
    return act === null || may(act, role);
  });
  return kept.length > 0 ? kept : undefined;
}

/** Checked before the role filter, since such a change may revoke the role itself. */
const movesStanding = (changes: RealtimeChange[] | null) =>
  changes === null ||
  changes.some((change) => ["member", "organization"].includes(subjectOf(change.action)));

export interface LiveStream {
  signal: AbortSignal;
  standing: () => Promise<string | null>;
}

type Pending = { kind: "ready" } | { kind: "tick" } | { kind: "notify"; payload: string };

/**
 * The hub may refuse before any byte (429, 503). The stream ends when its
 * client leaves, its caller loses standing, the hub ends it, or its
 * lifetime is over.
 */
export async function openStream(
  caller: { userId: string; reach: Reach; grant: Grant; address: ClientAddress | null },
  request: LiveStream,
): Promise<AsyncIterable<RealtimeEvent>> {
  const hub = currentHub();
  const pending: Pending[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  const push = (next: Pending) => {
    // A listener postgres.js re-made on reconnect outlives `unlisten()`, so drop its events.
    if (ended) return;
    pending.push(next);
    wake?.();
  };
  const end = () => {
    ended = true;
    wake?.();
  };
  const stream: HubStream = { userId: caller.userId, address: caller.address, end };
  const listener = await hub.admit(stream);
  let role: string | null = null;
  let subscription: { unlisten: () => Promise<void> } | null = null;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const close = async () => {
    ended = true;
    pending.length = 0;
    for (const timer of timers) clearTimeout(timer);
    request.signal.removeEventListener("abort", end);
    hub.release(stream);
    await subscription?.unlisten().catch(() => undefined);
  };
  try {
    role = await request.standing();
    if (role === null)
      throw forbidden("Not a member of this organization", "NO_ACTIVE_ORGANIZATION");
    subscription = await listener.listen(
      channelOf(caller.grant),
      (payload) => push({ kind: "notify", payload }),
      // Again after a reconnect, telling the client it may have missed changes.
      () => push({ kind: "ready" }),
    );
  } catch (error) {
    await close();
    throw error;
  }
  if (request.signal.aborted) end();
  else request.signal.addEventListener("abort", end, { once: true });
  const { heartbeatMs, lifetimeMs } = hub.timings;
  timers.push(setInterval(() => push({ kind: "tick" }), heartbeatMs));
  timers.push(setTimeout(end, lifetimeMs * (0.8 + Math.random() * 0.4)));

  async function* events(): AsyncGenerator<RealtimeEvent> {
    try {
      for (;;) {
        while (pending.length === 0 && !ended)
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        wake = null;
        const next = pending.shift();
        if (ended || !next) return;
        if (next.kind === "ready") {
          yield { type: "ready" };
          continue;
        }
        if (next.kind === "tick") {
          role = await request.standing();
          if (role === null) return;
          yield { type: "heartbeat" };
          continue;
        }
        const changes = changesOf(next.payload);
        if (movesStanding(changes)) {
          role = await request.standing();
          if (role === null) return;
        }
        const shown = visibleTo(role as string, changes);
        if (shown === undefined) continue;
        const heard = await realtimeAudienceHook.get()(
          caller.grant,
          caller.reach,
          role as string,
          shown,
        );
        if (heard !== undefined) yield { type: "changed", changes: heard };
      }
    } finally {
      await close();
    }
  }
  return events();
}
