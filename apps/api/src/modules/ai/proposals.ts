import { isDeepStrictEqual } from "node:util";
import type { ProposalField, ProposedValues } from "@app/types";
import { type CursorPage, LIMITS } from "@app/types";
import type { AiAcceptanceDTO, AiProposalDTO } from "@app/types/modules/ai/dto";
import type { AiFailure } from "@app/types/modules/ai/enums";
import { BY_TIME, decodeCursor, type ListName, pageFrom } from "../../common/cursor";
import { AppError, issueAt, notFound } from "../../common/errors";
import { BATCH_SIZE, drain, type MaintenanceTask, rowsRead } from "../../db/batch";
import { positionOf } from "../../db/keyset";
import { PROPOSAL_SUBJECTS, type ProposalSubjectType } from "../../db/tables";
import { type Grant, type Tx, withTransaction } from "../../db/tenant";
import { recordAudit } from "../audit";
import type { Caller } from "../auth";
import {
  decideProposalRow,
  deleteOldProposals,
  deleteOrphanedProposals,
  deleteProposalsOf,
  findProposal,
  findProposalInFlight,
  insertProposalRequest,
  listProposalRows,
  lockProposal,
  lockProposalsOf,
  type ProposalOf,
  type ProposalRow,
  proposalCounts,
  settleProposalRow,
} from "./queries";
import type { ProposalTask } from "./tasks";
import { admitAiRequest } from "./throttle";

/** AI output that would write a row is a proposal a person decides. */

type OfSubject = { name: string; proposal: { subject: ProposalSubjectType } };

const ofTask = (task: OfSubject, subjectId: string): ProposalOf => ({
  task: task.name,
  subjectType: task.proposal.subject,
  subjectId,
});

export function toProposalDTO(row: ProposalRow): AiProposalDTO {
  return {
    id: row.id,
    task: row.task,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    status: row.status,
    promptVersion: row.promptVersion,
    subjectRevision: row.subjectRevision,
    values: row.values ?? [],
    reason: row.reason,
    appliedFields: row.appliedFields ?? [],
    requestedBy: row.requestedBy,
    decidedBy: row.decidedBy,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

/**
 * Answers the one already in flight with `created` false, so asking twice asks once. When `created`,
 * the caller enqueues the job in the same transaction.
 */
export async function requestProposal(
  caller: Caller,
  task: OfSubject & { name: ProposalTask["name"] },
  subjectId: string,
  tx: Tx,
): Promise<{ proposal: ProposalRow; created: boolean }> {
  // Spent before the write, so a 429 rolls the request back.
  await admitAiRequest(caller);
  const of = ofTask(task, subjectId);
  const created = await insertProposalRequest(
    caller.grant,
    { ...of, requestedBy: caller.user.id },
    tx,
  );
  if (!created) {
    const inFlight = await findProposalInFlight(caller.grant, of, tx);
    if (!inFlight) throw new Error("A proposal in flight refused the request, and is gone");
    return { proposal: inFlight, created: false };
  }
  await recordAudit(
    {
      grant: caller.grant,
      action: "ai_proposal.requested",
      actor: caller.actor,
      targetType: task.proposal.subject,
      targetId: subjectId,
      metadata: { task: task.name },
    },
    tx,
  );
  return { proposal: created, created: true };
}

/** @public The door's (`index.ts`). */
export async function proposalToRun(grant: Grant, id: string): Promise<ProposalRow | null> {
  return findProposal(grant, id, null);
}

/** @public The door's (`index.ts`). */
export async function failProposal(grant: Grant, id: string, failure: AiFailure): Promise<void> {
  await settleProposalRow(grant, id, { status: "failed", reason: failure });
}

/**
 * For a subject gone when the job ran, so no proposal stays requested.
 * @public The door's (`index.ts`).
 */
export async function abandonProposal(grant: Grant, id: string): Promise<void> {
  await settleProposalRow(grant, id, { status: "failed", reason: "subject_gone" });
}

export async function getProposal(
  grant: Grant,
  task: OfSubject,
  subjectId: string,
  id: string,
): Promise<AiProposalDTO> {
  const row = await findProposal(grant, id, ofTask(task, subjectId));
  if (!row) throw notFound("AI proposal not found", "AI_PROPOSAL_NOT_FOUND");
  return toProposalDTO(row);
}

/** Newest first. The cursor is bound to the subject. */
export async function listProposals(
  grant: Grant,
  task: OfSubject,
  subjectId: string,
  list: ListName,
  { cursor, limit }: { cursor?: string; limit: number },
): Promise<CursorPage<AiProposalDTO>> {
  const filters = { subject: subjectId };
  const rows = await listProposalRows(grant, ofTask(task, subjectId), {
    after: decodeCursor(cursor, list, filters, BY_TIME),
    take: limit + 1,
  });
  return pageFrom(rows, {
    list,
    limit,
    filters,
    positionOf: (row) => positionOf(row.keys),
    map: toProposalDTO,
  });
}

export type ProposalDecision<Fs extends Record<string, ProposalField>> =
  | {
      decision: "accept";
      edits?: Partial<ProposedValues<Fs>>;
      confirmed?: readonly (keyof Fs & string)[];
    }
  | { decision: "reject" };

/**
 * Accepting a proposal made at another revision of its row is refused `AI_PROPOSAL_STALE`. A
 * sensitive value is applied only when edited or named in `confirmed`, and `appliedFields` says
 * which were.
 */
export async function decideProposal<Fs extends Record<string, ProposalField>, T>(
  caller: Caller,
  task: ProposalTask<Fs>,
  subjectId: string,
  id: string,
  decision: ProposalDecision<Fs>,
  on: {
    /** Locks the subject's row and answers its current revision. */
    guard: (tx: Tx) => Promise<{ revision: number }>;
    apply: (values: Partial<ProposedValues<Fs>>, tx: Tx) => Promise<T>;
  },
): Promise<{ proposal: AiProposalDTO; applied: T | null }> {
  const { grant } = caller;
  return withTransaction(async (tx) => {
    const row = await lockProposal(grant, id, ofTask(task, subjectId), tx);
    if (!row) throw notFound("AI proposal not found", "AI_PROPOSAL_NOT_FOUND");
    // Enforced here, not by the screen: a failed or declined proposal holds nothing to apply.
    if (row.status !== "proposed" || !row.values)
      throw new AppError(
        `This proposal is ${row.status}: only a proposed one is decided`,
        "AI_PROPOSAL_CLOSED",
      );
    const subjectNow = await on.guard(tx);
    if (decision.decision === "accept" && subjectNow.revision !== row.subjectRevision)
      throw new AppError(
        `This proposal was made at revision ${row.subjectRevision}, and its row is at ${subjectNow.revision}: ask for another`,
        "AI_PROPOSAL_STALE",
      );
    let status: "accepted" | "edited" | "rejected" = "rejected";
    let applied: T | null = null;
    let appliedFields: string[] | null = null;
    if (decision.decision === "accept") {
      const edits = (decision.edits ?? {}) as Record<string, unknown>;
      const confirmed = new Set<string>(decision.confirmed ?? []);
      const values: Record<string, unknown> = {};
      let asProposed = true;
      for (const proposed of row.values) {
        const edit = edits[proposed.field];
        if (edit !== undefined) {
          values[proposed.field] = edit;
          if (!isDeepStrictEqual(edit, proposed.value)) asProposed = false;
        } else if (!proposed.sensitive || confirmed.has(proposed.field))
          values[proposed.field] = proposed.value;
      }
      appliedFields = Object.keys(values);
      if (appliedFields.length === 0)
        throw new AppError("Nothing of the proposal would be applied", "VALIDATION_ERROR", {
          issues: [
            issueAt(
              "body",
              ["confirmed"],
              "Confirm a sensitive value, edit one, or reject the proposal",
            ),
          ],
        });
      applied = await on.apply(values as Partial<ProposedValues<Fs>>, tx);
      status = asProposed ? "accepted" : "edited";
    }
    const decided = await decideProposalRow(
      grant,
      id,
      { status, appliedFields, decidedBy: caller.user.id },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: `ai_proposal.${status}`,
        actor: caller.actor,
        targetType: task.proposal.subject,
        targetId: subjectId,
        metadata: { task: task.name, promptVersion: row.promptVersion ?? 0 },
      },
      tx,
    );
    return { proposal: toProposalDTO(decided), applied };
  });
}

/**
 * The one way to delete a subject's row. It locks the proposals before `run` locks the row, the same
 * order a decision takes, so no caller can deadlock it.
 * @public The door's (`index.ts`).
 */
export async function deleteSubject<T>(
  grant: Grant,
  subjectType: ProposalSubjectType,
  subjectId: string,
  tx: Tx,
  run: () => Promise<T>,
): Promise<T> {
  await discardProposalsOf(grant, subjectType, subjectId, tx);
  return run();
}

async function discardProposalsOf(
  grant: Grant,
  subjectType: ProposalSubjectType,
  subjectId: string,
  tx: Tx,
): Promise<void> {
  const of = { subjectType, subjectId };
  await lockProposalsOf(grant, of, tx);
  await deleteProposalsOf(grant, of, tx);
}

/** By prompt version, over the days proposals are kept. */
export async function aiAcceptance(grant: Grant): Promise<AiAcceptanceDTO> {
  const byVersion = new Map<string, AiAcceptanceDTO["tasks"][number]>();
  for (const { task, promptVersion, status, count } of await proposalCounts(grant)) {
    const key = `${task}@${promptVersion}`;
    const entry = byVersion.get(key) ?? {
      task,
      promptVersion,
      open: 0,
      accepted: 0,
      edited: 0,
      rejected: 0,
      acceptanceRate: null,
    };
    if (status === "proposed") entry.open += count;
    if (status === "accepted" || status === "edited" || status === "rejected")
      entry[status] += count;
    byVersion.set(key, entry);
  }
  return {
    tasks: [...byVersion.values()].map((entry) => {
      const decided = entry.accepted + entry.edited + entry.rejected;
      return { ...entry, acceptanceRate: decided === 0 ? null : entry.accepted / decided };
    }),
  };
}

/** Also deletes proposals whose row is gone, such as one requested while its row was being deleted. */
export function proposalsMaintenance(batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    ...PROPOSAL_SUBJECTS.map(({ type, table }) => ({
      label: `AI proposals of a gone ${type} deleted`,
      run: () =>
        drain({
          label: `AI proposals of a gone ${type} deleted`,
          consumes: true,
          batchSize,
          page: () => deleteOrphanedProposals(type, table, batchSize),
        }).then(rowsRead),
    })),
    {
      label: "expired AI proposals deleted",
      run: () =>
        drain({
          label: "expired AI proposals deleted",
          consumes: true,
          batchSize,
          page: () => deleteOldProposals({ days: LIMITS.aiProposalKeptDays }, batchSize),
        }).then(rowsRead),
    },
  ];
}
