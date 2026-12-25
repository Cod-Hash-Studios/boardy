import type { MixedFrom, ProposalDifference } from "@app/types/modules/proposals/dto";
import type { ProposalState } from "@app/types/modules/proposals/enums";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import type { ElementNameDTO } from "@app/types/modules/screens/dto";
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  sql,
  sum,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Age, fromNow, olderThan } from "../../db/age";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../db/batch";
import { latestFirst, oldestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { bumpRevision } from "../../db/revision";
import { user } from "../../db/schema/auth";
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
import type { ObjectKey } from "../storage";
import { proposalLinks, proposalOpinions, proposalScreens, proposals } from "./schema";

declare module "../../db/tenant" {
  interface GrantReasons {
    "proposal-link": "a client's request names a live link by its token, or by the id an address we signed carries (PRP-19): the grant reads that link's own organization, for that request";
  }
  interface CrossTenantReasons {
    "proposal-link-retention": {
      kind: "retention";
      why: "db:cleanup deletes the clients' links closed for a while that sign no opinion, in every organization";
    };
  }
  interface TenantLookupReasons {
    "proposal-link": "a client's link's token is its public face, and its id in the addresses we sign: whoever holds either finds the link still open, in a live organization";
  }
}

const changes = (layer: "mood" | "layout" | "content") =>
  layer === "mood"
    ? sql<boolean>`${proposals.difference}->'mood' <> '{}'::jsonb`
    : sql<boolean>`${proposals.difference}->${sql.raw(`'${layer}'`)} <> '[]'::jsonb`;

/** Who decided, beside who wrote. */
const decider = alias(user, "decider");

const PROPOSAL_COLUMNS = {
  id: proposals.id,
  boardId: proposals.boardId,
  screenId: proposals.screenId,
  sectionId: proposals.sectionId,
  letter: proposals.letter,
  name: proposals.name,
  note: proposals.note,
  mixedFrom: proposals.mixedFrom,
  state: proposals.state,
  authorUserId: proposals.authorUserId,
  authorAgentLinkId: proposals.authorAgentLinkId,
  decidedAt: proposals.decidedAt,
  decidedByUserId: proposals.decidedByUserId,
  decidedThroughAgentLinkId: proposals.decidedThroughAgentLinkId,
  decisionReason: proposals.decisionReason,
  decisionSaid: proposals.decisionSaid,
  revision: proposals.revision,
  writing: proposals.writing,
  createdAt: proposals.createdAt,
};
export type ProposalRow = {
  id: string;
  boardId: string;
  screenId: string | null;
  sectionId: string | null;
  letter: string;
  name: string;
  note: string;
  mixedFrom: MixedFrom[] | null;
  state: ProposalState;
  authorUserId: string | null;
  authorAgentLinkId: string | null;
  decidedAt: Date | null;
  decidedByUserId: string | null;
  decidedThroughAgentLinkId: string | null;
  decisionReason: string | null;
  decisionSaid: string | null;
  revision: number;
  writing: number;
  createdAt: Date;
};
/** A proposal with the name of who decided of it. */
export type DecidedProposal = ProposalRow & {
  deciderName: string | null;
  deciderEmail: string | null;
};
export type ListedProposal = DecidedProposal & {
  authorName: string | null;
  authorEmail: string | null;
  mood: boolean;
  layout: boolean;
  content: boolean;
};

/** A board's proposals, or one of them, the newest first, with who wrote each. */
export async function listedProposals(
  grant: Grant,
  of: { boardId: string; state?: ProposalState | undefined } | { id: string },
  tx: Executor = executor(),
): Promise<ListedProposal[]> {
  return tx
    .select({
      ...PROPOSAL_COLUMNS,
      authorName: user.name,
      authorEmail: user.email,
      deciderName: decider.name,
      deciderEmail: decider.email,
      mood: changes("mood"),
      layout: changes("layout"),
      content: changes("content"),
    })
    .from(proposals)
    .leftJoin(user, eq(user.id, proposals.authorUserId))
    .leftJoin(decider, eq(decider.id, proposals.decidedByUserId))
    .where(
      scoped(
        proposals,
        grant,
        "id" in of
          ? eq(proposals.id, of.id)
          : and(
              eq(proposals.boardId, of.boardId),
              of.state ? eq(proposals.state, of.state) : undefined,
            ),
      ),
    )
    .orderBy(...latestFirst(proposals.createdAt, proposals.id))
    .limit(PROPOSAL_LIMITS.listed);
}

/** The proposals of a board a person decided of, the last decided first. */
export async function decidedProposals(grant: Grant, boardId: string): Promise<DecidedProposal[]> {
  return executor()
    .select({ ...PROPOSAL_COLUMNS, deciderName: decider.name, deciderEmail: decider.email })
    .from(proposals)
    .leftJoin(decider, eq(decider.id, proposals.decidedByUserId))
    .where(scoped(proposals, grant, eq(proposals.boardId, boardId), ne(proposals.state, "open")))
    .orderBy(...latestFirst(proposals.decidedAt, proposals.id))
    .limit(PROPOSAL_LIMITS.listed);
}

export async function findProposal(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<ProposalRow | null> {
  return oneOrNull(
    tx
      .select(PROPOSAL_COLUMNS)
      .from(proposals)
      .where(scoped(proposals, grant, eq(proposals.id, id)))
      .limit(1),
  );
}

export async function lockProposal(
  grant: Grant,
  id: string,
  tx: Executor,
): Promise<ProposalRow | null> {
  return oneOrNull(
    locked(
      proposals,
      tx
        .select(PROPOSAL_COLUMNS)
        .from(proposals)
        .where(scoped(proposals, grant, eq(proposals.id, id)))
        .limit(1),
    ),
  );
}

/** What each of some proposals changes, by id. */
export async function differencesOf(
  grant: Grant,
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<Map<string, ProposalDifference>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: proposals.id, difference: proposals.difference })
    .from(proposals)
    .where(scoped(proposals, grant, inArray(proposals.id, [...ids])));
  return new Map(rows.map((row) => [row.id, row.difference]));
}

const SCREEN_COLUMNS = {
  proposalId: proposalScreens.proposalId,
  screenId: proposalScreens.screenId,
  baseKey: proposalScreens.baseKey,
  baseSha256: proposalScreens.baseSha256,
  baseBytes: proposalScreens.baseBytes,
  fileKey: proposalScreens.fileKey,
  fileBytes: proposalScreens.fileBytes,
  elements: proposalScreens.elements,
};

/** A screen as a proposal kept left it, and the file it had before. */
export interface KeptScreen {
  screenId: string;
  keptSha256: string;
  beforeKey: ObjectKey;
  beforeVersions: string[];
  beforeBytes: number;
}
/** With the proposal and the place it stands behind. */
export interface Kept extends KeptScreen {
  proposalId: string;
  targetScreenId: string | null;
  sectionId: string | null;
}

/** A proposal's screen, with its proposal. */
const OF_PROPOSAL = and(
  eq(proposals.organizationId, proposalScreens.organizationId),
  eq(proposals.id, proposalScreens.proposalId),
);

/** What the proposals kept made of some screens, or the one kept behind a place of its own. */
export async function keptOn(
  grant: Grant,
  of: readonly string[] | Target,
  tx: Executor = executor(),
): Promise<Kept[]> {
  if (!("screenId" in of || "sectionId" in of) && of.length === 0) return [];
  const rows = await tx
    .select({
      proposalId: proposalScreens.proposalId,
      screenId: proposalScreens.screenId,
      targetScreenId: proposals.screenId,
      sectionId: proposals.sectionId,
      keptSha256: proposalScreens.keptSha256,
      beforeKey: proposalScreens.beforeKey,
      beforeVersions: proposalScreens.beforeVersions,
      beforeBytes: proposalScreens.beforeBytes,
    })
    .from(proposalScreens)
    .innerJoin(proposals, OF_PROPOSAL)
    .where(
      scoped(
        proposalScreens,
        grant,
        "screenId" in of || "sectionId" in of
          ? behind(of)
          : inArray(proposalScreens.screenId, [...of]),
        isNotNull(proposalScreens.keptSha256),
      ),
    );
  return rows.flatMap(({ keptSha256, beforeKey, beforeVersions, beforeBytes, ...row }) =>
    keptSha256 && beforeKey && beforeVersions && beforeBytes !== null
      ? [{ ...row, keptSha256, beforeKey, beforeVersions, beforeBytes }]
      : [],
  );
}
export type ProposalScreenValues = {
  screenId: string;
  baseKey: ObjectKey;
  baseSha256: string;
  baseBytes: number;
  fileKey: ObjectKey | null;
  fileBytes: number;
  elements: (ElementNameDTO & { id: string })[];
};
export type ProposalScreenRow = ProposalScreenValues & { proposalId: string };

export async function screensOfProposals(
  grant: Grant,
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<ProposalScreenRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select(SCREEN_COLUMNS)
    .from(proposalScreens)
    .where(scoped(proposalScreens, grant, inArray(proposalScreens.proposalId, [...ids])));
}

/** The screens each of some proposals is on, by their ids alone. */
export async function screenIdsOf(
  grant: Grant,
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<{ proposalId: string; screenId: string }[]> {
  if (ids.length === 0) return [];
  return tx
    .select({ proposalId: proposalScreens.proposalId, screenId: proposalScreens.screenId })
    .from(proposalScreens)
    .where(scoped(proposalScreens, grant, inArray(proposalScreens.proposalId, [...ids])));
}

/** A proposal's screen drawn as it shows it: `imageOf` says what of. */
export type ProposalImageRow = {
  imageKey: ObjectKey | null;
  imageOf: string | null;
  imageWidth: number | null;
  imageDrawnAt: Date | null;
};

export async function imageOfProposal(
  grant: Grant,
  proposalId: string,
  screenId: string,
): Promise<ProposalImageRow | null> {
  return oneOrNull(
    executor()
      .select({
        imageKey: proposalScreens.imageKey,
        imageOf: proposalScreens.imageOf,
        imageWidth: proposalScreens.imageWidth,
        imageDrawnAt: proposalScreens.imageDrawnAt,
      })
      .from(proposalScreens)
      .where(
        scoped(
          proposalScreens,
          grant,
          eq(proposalScreens.proposalId, proposalId),
          eq(proposalScreens.screenId, screenId),
        ),
      )
      .limit(1),
  );
}

export async function setProposalImage(
  grant: Grant,
  { proposalId, screenId }: { proposalId: string; screenId: string },
  image: { imageKey: ObjectKey; imageOf: string; imageWidth: number },
  tx: Executor,
): Promise<void> {
  await tx
    .update(proposalScreens)
    .set({ ...image, imageDrawnAt: sql`now()` })
    .where(
      scoped(
        proposalScreens,
        grant,
        eq(proposalScreens.proposalId, proposalId),
        eq(proposalScreens.screenId, screenId),
      ),
    );
}

/** One screen of a proposal, with what the proposal changes and the place it stands behind. */
export type ProposalPageRow = ProposalScreenRow & {
  difference: ProposalDifference;
  targetScreenId: string | null;
  sectionId: string | null;
};

/** One screen of a proposal of a board, with what it changes: what its page is made of. */
export async function pageOfProposal(
  grant: Grant,
  at: { boardId: string; proposalId: string; screenId: string },
): Promise<ProposalPageRow | null> {
  return oneOrNull(
    executor()
      .select({
        ...SCREEN_COLUMNS,
        difference: proposals.difference,
        targetScreenId: proposals.screenId,
        sectionId: proposals.sectionId,
      })
      .from(proposalScreens)
      .innerJoin(proposals, OF_PROPOSAL)
      .where(
        scoped(
          proposalScreens,
          grant,
          eq(proposalScreens.proposalId, at.proposalId),
          eq(proposalScreens.screenId, at.screenId),
          eq(proposals.boardId, at.boardId),
        ),
      )
      .limit(1),
  );
}

export type Target = { screenId: string } | { sectionId: string };

const behind = (target: Target) =>
  "screenId" in target
    ? eq(proposals.screenId, target.screenId)
    : eq(proposals.sectionId, target.sectionId);

/** The letters taken behind a screen or a section, whose board the caller holds locked. */
export async function lettersBehind(
  grant: Grant,
  target: Target,
  tx: Executor,
): Promise<Set<string>> {
  const rows = await tx
    .select({ letter: proposals.letter })
    .from(proposals)
    .where(scoped(proposals, grant, behind(target)));
  return new Set(rows.map((row) => row.letter));
}

/** The proposals behind a screen or a section, by letter. */
export async function proposalsBehind(grant: Grant, target: Target): Promise<ProposalRow[]> {
  return executor()
    .select(PROPOSAL_COLUMNS)
    .from(proposals)
    .where(scoped(proposals, grant, behind(target)))
    .orderBy(asc(proposals.letter));
}

/** The proposals behind some screens and sections of a board, decided ones included, by letter. */
export async function proposalsAt(
  grant: Grant,
  boardId: string,
  places: readonly string[],
): Promise<ProposalRow[]> {
  const ids = [...places];
  return executor()
    .select(PROPOSAL_COLUMNS)
    .from(proposals)
    .where(
      scoped(
        proposals,
        grant,
        and(
          eq(proposals.boardId, boardId),
          or(inArray(proposals.screenId, ids), inArray(proposals.sectionId, ids)),
        ),
      ),
    )
    .orderBy(asc(proposals.letter), asc(proposals.id));
}

/** The proposals behind a screen or a section, held in their ids' order. */
export async function lockBehind(
  grant: Grant,
  target: Target,
  tx: Executor,
): Promise<ProposalRow[]> {
  return locked(
    proposals,
    tx
      .select(PROPOSAL_COLUMNS)
      .from(proposals)
      .where(scoped(proposals, grant, behind(target)))
      .orderBy(asc(proposals.id)),
  );
}

export type Decision = Pick<
  ProposalRow,
  | "state"
  | "decidedAt"
  | "decidedByUserId"
  | "decidedThroughAgentLinkId"
  | "decisionReason"
  | "decisionSaid"
>;
/** What a proposal nobody decided of holds. */
export const OPEN = {
  state: "open",
  decidedAt: null,
  decidedByUserId: null,
  decidedThroughAgentLinkId: null,
  decisionReason: null,
  decisionSaid: null,
} as const satisfies Decision;

export async function setDecision(
  grant: Grant,
  ids: readonly string[],
  decision: Decision,
  tx: Executor,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(proposals)
    .set({ ...decision, revision: bumpRevision(proposals.revision) })
    .where(scoped(proposals, grant, inArray(proposals.id, [...ids])));
}

/** What proposals kept no more hold of their screens, let go. */
export async function clearKept(grant: Grant, ids: readonly string[], tx: Executor): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(proposalScreens)
    .set({ keptSha256: null, beforeKey: null, beforeVersions: null, beforeBytes: null })
    .where(
      scoped(
        proposalScreens,
        grant,
        inArray(proposalScreens.proposalId, [...ids]),
        isNotNull(proposalScreens.keptSha256),
      ),
    );
}

export async function setKept(
  grant: Grant,
  proposalId: string,
  { screenId, ...kept }: KeptScreen,
  tx: Executor,
): Promise<void> {
  await tx
    .update(proposalScreens)
    .set(kept)
    .where(
      scoped(
        proposalScreens,
        grant,
        eq(proposalScreens.proposalId, proposalId),
        eq(proposalScreens.screenId, screenId),
      ),
    );
}

export interface ProposalValues {
  name: string;
  note: string;
  difference: ProposalDifference;
  sizeBytes: number;
  mixedFrom: MixedFrom[] | null;
}

export async function insertProposal(
  grant: Grant,
  values: ProposalValues & {
    boardId: string;
    letter: string;
    authorUserId: string;
    authorAgentLinkId: string | null;
  } & Target,
  tx: Executor,
): Promise<string> {
  const row = await one(
    tx.insert(proposals).values(scopedValues(grant, values)).returning({ id: proposals.id }),
    "an insert answers its row",
  );
  return row.id;
}

export async function insertProposalScreens(
  grant: Grant,
  proposalId: string,
  rows: readonly ProposalScreenValues[],
  tx: Executor,
): Promise<void> {
  await tx
    .insert(proposalScreens)
    .values(rows.map((row) => scopedValues(grant, { ...row, proposalId })));
}

export async function deleteProposalScreens(
  grant: Grant,
  proposalId: string,
  tx: Executor,
): Promise<void> {
  await tx
    .delete(proposalScreens)
    .where(scoped(proposalScreens, grant, eq(proposalScreens.proposalId, proposalId)));
}

/** A proposal written again: open, whatever was decided of what it was. */
export async function rewriteProposal(
  grant: Grant,
  id: string,
  values: ProposalValues & { authorUserId: string; authorAgentLinkId: string | null },
  tx: Executor,
): Promise<void> {
  await tx
    .update(proposals)
    .set({
      ...values,
      ...OPEN,
      revision: bumpRevision(proposals.revision),
      writing: bumpRevision(proposals.writing),
    })
    .where(scoped(proposals, grant, eq(proposals.id, id)));
}

export async function deleteProposalRow(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx.delete(proposals).where(scoped(proposals, grant, eq(proposals.id, id)));
}

/**
 * The proposals of the organization left with no screen once `screenId` is gone: a section's stays
 * when its screens go one by one.
 */
export async function deleteProposalsWithout(
  grant: Grant,
  screenId: string,
  tx: Executor,
): Promise<void> {
  const others = tx
    .select({ id: proposalScreens.proposalId })
    .from(proposalScreens)
    .where(scoped(proposalScreens, grant, ne(proposalScreens.screenId, screenId)));
  await tx.delete(proposals).where(scoped(proposals, grant, notInArray(proposals.id, others)));
}

/**
 * The bytes the organization's proposals keep, whatever holds them: a base once, however many stand
 * on it, and beside its screen's own file, which another may replace at any time. What a screen was
 * before one was kept is such a base.
 */
export async function bytesOfProposals(grant: Grant, tx: Executor): Promise<number> {
  const bases = tx
    .selectDistinct({ key: proposalScreens.baseKey, bytes: proposalScreens.baseBytes })
    .from(proposalScreens)
    .where(scoped(proposalScreens, grant))
    .union(
      tx
        .selectDistinct({
          key: sql<ObjectKey>`${proposalScreens.beforeKey}`,
          bytes: sql<number>`${proposalScreens.beforeBytes}`,
        })
        .from(proposalScreens)
        .where(scoped(proposalScreens, grant, isNotNull(proposalScreens.beforeKey))),
    )
    .as("bases");
  const [baseRows, fileRows, differenceRows] = await Promise.all([
    tx.select({ bytes: sum(bases.bytes).mapWith(Number) }).from(bases),
    tx
      .select({ bytes: sum(proposalScreens.fileBytes).mapWith(Number) })
      .from(proposalScreens)
      .where(scoped(proposalScreens, grant)),
    tx
      .select({ bytes: sum(proposals.sizeBytes).mapWith(Number) })
      .from(proposals)
      .where(scoped(proposals, grant)),
  ]);
  return [baseRows, fileRows, differenceRows].reduce((all, rows) => all + (rows[0]?.bytes ?? 0), 0);
}

// A client's link (PRP-19)

const LINK_COLUMNS = {
  id: proposalLinks.id,
  boardId: proposalLinks.boardId,
  name: proposalLinks.name,
  places: proposalLinks.places,
  tokenHash: proposalLinks.tokenHash,
  createdAt: proposalLinks.createdAt,
  expiresAt: proposalLinks.expiresAt,
};
export type ProposalLinkRow = {
  id: string;
  boardId: string;
  name: string;
  places: string[];
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
};

const opens = () => and(isNull(proposalLinks.revokedAt), gt(proposalLinks.expiresAt, sql`now()`));

/** A board's links that open, the newest first. */
export async function openLinks(grant: Grant, boardId: string): Promise<ProposalLinkRow[]> {
  return executor()
    .select(LINK_COLUMNS)
    .from(proposalLinks)
    .where(scoped(proposalLinks, grant, eq(proposalLinks.boardId, boardId), opens()))
    .orderBy(...latestFirst(proposalLinks.createdAt, proposalLinks.id));
}

export async function countOpenLinks(grant: Grant, boardId: string, tx: Executor): Promise<number> {
  const [row] = await tx
    .select({ links: count() })
    .from(proposalLinks)
    .where(scoped(proposalLinks, grant, eq(proposalLinks.boardId, boardId), opens()));
  return row?.links ?? 0;
}

export async function openLink(grant: Grant, id: string): Promise<ProposalLinkRow | null> {
  return oneOrNull(
    executor()
      .select(LINK_COLUMNS)
      .from(proposalLinks)
      .where(scoped(proposalLinks, grant, eq(proposalLinks.id, id), opens()))
      .limit(1),
  );
}

export interface OpenedLink {
  link: ProposalLinkRow;
  grant: Grant;
}

/** A link that opens now, by its token's hash or by the id its pages' addresses sign. */
export async function linkOpened(
  by: { tokenHash: string } | { id: string },
  tx: Executor = executor(),
): Promise<OpenedLink | null> {
  const row = await oneOrNull(
    tx
      .select({ ...LINK_COLUMNS, organizationId: proposalLinks.organizationId })
      .from(proposalLinks)
      .where(
        tenantFrom(
          "proposal-link",
          proposalLinks,
          "id" in by ? eq(proposalLinks.id, by.id) : eq(proposalLinks.tokenHash, by.tokenHash),
          opens(),
        ),
      )
      .limit(1),
  );
  if (!row) return null;
  const { organizationId, ...link } = row;
  return { link, grant: grantAccess(organizationId, "proposal-link") };
}

export async function insertLink(
  grant: Grant,
  {
    days,
    ...values
  }: Pick<ProposalLinkRow, "boardId" | "name" | "places" | "tokenHash"> & {
    createdByUserId: string;
    days: number;
  },
  tx: Executor,
): Promise<ProposalLinkRow> {
  return one(
    tx
      .insert(proposalLinks)
      .values(scopedValues(grant, { ...values, expiresAt: fromNow({ days }) }))
      .returning(LINK_COLUMNS),
    "an insert answers its row",
  );
}

/** Taken back, once: `false` when it opened no more already. */
export async function revokeLink(grant: Grant, id: string, tx: Executor): Promise<boolean> {
  const rows = await tx
    .update(proposalLinks)
    .set({ revokedAt: sql`now()` })
    .where(scoped(proposalLinks, grant, eq(proposalLinks.id, id), opens()))
    .returning({ id: proposalLinks.id });
  return rows.length > 0;
}

/**
 * Links that opened nothing for a while, by their expiry or taken back, and through which nothing
 * that stands was said: the others sign it with their client's name.
 */
export function deleteClosedLinks(closed: Age, options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  const said = tx
    .select({ linkId: proposalOpinions.linkId })
    .from(proposalOpinions)
    .where(eq(proposalOpinions.linkId, proposalLinks.id));
  return drain({
    label: "deleteClosedLinks",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(proposalLinks)
        .where(
          crossTenant(
            "proposal-link-retention",
            inArray(
              proposalLinks.id,
              tx
                .select({ id: proposalLinks.id })
                .from(proposalLinks)
                .where(
                  and(
                    or(
                      olderThan(proposalLinks.expiresAt, closed),
                      olderThan(proposalLinks.revokedAt, closed),
                    ),
                    notExists(said),
                  ),
                )
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: proposalLinks.id }),
  }).then(rowsRead);
}

/** What a client said, and their name. */
export interface OpinionRow {
  proposalId: string;
  name: string;
  words: string;
  version: string;
  createdAt: Date;
}

/** What clients said of some proposals, the first said first. */
export async function opinionsOf(
  grant: Grant,
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<OpinionRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select({
      proposalId: proposalOpinions.proposalId,
      name: proposalLinks.name,
      words: proposalOpinions.words,
      version: proposalOpinions.version,
      createdAt: proposalOpinions.createdAt,
    })
    .from(proposalOpinions)
    .innerJoin(
      proposalLinks,
      and(
        eq(proposalLinks.organizationId, proposalOpinions.organizationId),
        eq(proposalLinks.id, proposalOpinions.linkId),
      ),
    )
    .where(scoped(proposalOpinions, grant, inArray(proposalOpinions.proposalId, [...ids])))
    .orderBy(...oldestFirst(proposalOpinions.createdAt, proposalLinks.id));
}

/** What was said through one link, a place each. */
export async function opinionsThrough(grant: Grant, linkId: string) {
  return executor()
    .select({
      place: proposalOpinions.place,
      proposalId: proposalOpinions.proposalId,
      words: proposalOpinions.words,
      version: proposalOpinions.version,
    })
    .from(proposalOpinions)
    .where(scoped(proposalOpinions, grant, eq(proposalOpinions.linkId, linkId)));
}

/** A client's word of a place, over the one they gave before; `false` when it is the same. */
export async function setOpinion(
  grant: Grant,
  values: { linkId: string; place: string; proposalId: string; words: string; version: string },
  tx: Executor,
): Promise<boolean> {
  const { proposalId, words, version } = values;
  const rows = await tx
    .insert(proposalOpinions)
    .values(scopedValues(grant, values))
    .onConflictDoUpdate({
      target: [proposalOpinions.linkId, proposalOpinions.place],
      set: { proposalId, words, version, createdAt: sql`now()` },
      setWhere: or(
        ne(proposalOpinions.proposalId, proposalId),
        ne(proposalOpinions.words, words),
        ne(proposalOpinions.version, version),
      ),
    })
    .returning({ linkId: proposalOpinions.linkId });
  return rows.length > 0;
}
