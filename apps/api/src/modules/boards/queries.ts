import type { BoardHeld, BoardObject } from "@app/types/modules/boards/dto";
import type { NodeKind, PublicationDevice } from "@app/types/modules/boards/enums";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import {
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { oldestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { bumpRevision } from "../../db/revision";
import { member } from "../../db/schema/auth";
import {
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../db/tenant";
import type { FindTargetHolder } from "../access";
import { boardNodes, boardPages, boardPublications, boards } from "./schema";

declare module "../../db/tenant" {
  interface GrantReasons {
    "board-public-link": "a visitor's request names a live board by its public link's token (BRD-41): the grant reads that board's own organization, for that read";
    "board-publication": "a visitor's request names a published prototype by its token (BRD-71): the grant reads that board's own organization, for that read";
    "board-link": "a link names a board alone: the one statement that finds its organization joins the person's own membership of it (boardHolder)";
  }
  interface TenantLookupReasons {
    "board-public-link": "a public link's token is the board's public face: whoever holds it finds its live board, in a live organization";
    "board-publication": "a published prototype's token is its public face: whoever holds it finds it, its board and its page live, in a live organization";
    "board-link": "a link names a board alone, whichever organization the person's session holds: found among their own live organizations";
  }
}

const BOARD_COLUMNS = {
  id: boards.id,
  projectId: boards.projectId,
  name: boards.name,
  archivedAt: boards.archivedAt,
  lastChangedAt: boards.lastChangedAt,
  lastHandChangeAt: boards.lastHandChangeAt,
  openPassLinkId: boards.openPassLinkId,
  openPassAgent: boards.openPassAgent,
  openPassAt: boards.openPassAt,
  revision: boards.revision,
  publicToken: boards.publicToken,
  background: boards.background,
};
export type BoardRow = {
  id: string;
  projectId: string;
  name: string;
  archivedAt: Date | null;
  lastChangedAt: Date;
  /** The last change a person made by hand; `null` until the first. */
  lastHandChangeAt: Date | null;
  /** The agent's pass under way (AGT-09): its link, its name, its last write; all `null` with none. */
  openPassLinkId: string | null;
  openPassAgent: string | null;
  openPassAt: Date | null;
  revision: number;
  publicToken: string | null;
  background: string | null;
};

const PAGE_COLUMNS = {
  id: boardPages.id,
  boardId: boardPages.boardId,
  name: boardPages.name,
  position: boardPages.position,
  archivedAt: boardPages.archivedAt,
  revision: boardPages.revision,
};
export type PageRow = {
  id: string;
  boardId: string;
  name: string;
  position: number;
  archivedAt: Date | null;
  revision: number;
};

const NODE_COLUMNS = {
  id: boardNodes.id,
  pageId: boardNodes.pageId,
  kind: boardNodes.kind,
  parentId: boardNodes.parentId,
  depth: boardNodes.depth,
  name: boardNodes.name,
  x: boardNodes.x,
  y: boardNodes.y,
  w: boardNodes.w,
  h: boardNodes.h,
  object: boardNodes.object,
  held: boardNodes.held,
  color: boardNodes.color,
  archivedAt: boardNodes.archivedAt,
  revision: boardNodes.revision,
  placeChangedIn: boardNodes.placeChangedIn,
  lookChangedIn: boardNodes.lookChangedIn,
};
export type NodeRow = {
  id: string;
  pageId: string;
  kind: NodeKind;
  parentId: string | null;
  depth: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  object: BoardObject | null;
  held: BoardHeld | null;
  color: string | null;
  archivedAt: Date | null;
  revision: number;
  placeChangedIn: number;
  lookChangedIn: number;
};

/** The page revision a batch stamps on the facets it writes. */
export type Stamp = Partial<{ placeChangedIn: number; lookChangedIn: number }>;

// Boards

/** The live boards of some projects, by name (PRJ-05, PRJ-08, the projects' figures). */
export async function liveBoardsOf(
  grant: Grant,
  projectIds: readonly string[],
  tx: Executor = executor(),
): Promise<BoardRow[]> {
  if (projectIds.length === 0) return [];
  return tx
    .select(BOARD_COLUMNS)
    .from(boards)
    .where(scoped(boards, grant, inArray(boards.projectId, projectIds), isNull(boards.archivedAt)))
    .orderBy(asc(boards.name), asc(boards.id));
}

export async function countLiveBoards(
  grant: Grant,
  projectId: string,
  tx: Executor,
): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(boards)
    .where(scoped(boards, grant, eq(boards.projectId, projectId), isNull(boards.archivedAt)));
  return row?.count ?? 0;
}

/** One board, archived or not: `null` for none of the organization's. */
export async function findBoard(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<BoardRow | null> {
  return oneOrNull(
    tx
      .select(BOARD_COLUMNS)
      .from(boards)
      .where(scoped(boards, grant, eq(boards.id, id)))
      .limit(1),
  );
}

/** Each of `ids` in the grant's organization, id and name, in one read. */
export function boardNamesOf(grant: Grant, ids: readonly string[], tx: Executor = executor()) {
  return tx
    .select({ id: boards.id, name: boards.name })
    .from(boards)
    .where(scoped(boards, grant, inArray(boards.id, [...ids])));
}

export async function lockBoard(grant: Grant, id: string, tx: Executor): Promise<BoardRow | null> {
  return oneOrNull(
    locked(
      boards,
      tx
        .select(BOARD_COLUMNS)
        .from(boards)
        .where(scoped(boards, grant, eq(boards.id, id), isNull(boards.archivedAt)))
        .limit(1),
    ),
  );
}

export async function insertBoard(
  grant: Grant,
  values: { projectId: string; name: string; background?: string | null },
  tx: Executor,
): Promise<BoardRow> {
  return one(
    tx.insert(boards).values(scopedValues(grant, values)).returning(BOARD_COLUMNS),
    "the board inserted",
  );
}

/** A board's name, its background, or both, as its revision moves on. */
export async function updateBoardRow(
  grant: Grant,
  id: string,
  values: { name?: string; background?: string | null },
  tx: Executor,
): Promise<void> {
  await tx
    .update(boards)
    .set({ ...values, lastChangedAt: sql`now()`, revision: bumpRevision(boards.revision) })
    .where(scoped(boards, grant, eq(boards.id, id)));
}

/** BRD-41: its public link's token set, or `null` to take the link back. No revision: the board is as it was. */
export async function setBoardPublicToken(
  grant: Grant,
  id: string,
  token: string | null,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boards)
    .set({ publicToken: token })
    .where(scoped(boards, grant, eq(boards.id, id)));
}

/**
 * BRD-41: the live board a public link's token names, in a live organization, with the grant that
 * reads it: the one lookup a visitor's request makes before any of the board is read.
 */
export async function boardByPublicToken(
  token: string,
): Promise<{ board: BoardRow; grant: Grant } | null> {
  const row = await oneOrNull(
    executor()
      .select({ ...BOARD_COLUMNS, organizationId: boards.organizationId })
      .from(boards)
      .where(
        tenantFrom(
          "board-public-link",
          boards,
          eq(boards.publicToken, token),
          isNull(boards.archivedAt),
        ),
      )
      .limit(1),
  );
  if (!row) return null;
  const { organizationId, ...board } = row;
  return { board, grant: grantAccess(organizationId, "board-public-link") };
}

/** Filled into `access`' `targetsHook.holders`: where a board a link names is, among the person's. */
export const boardHolder: FindTargetHolder = async (personId, id) => {
  const row = await oneOrNull(
    executor()
      .select({ organizationId: boards.organizationId })
      .from(boards)
      .innerJoin(member, eq(member.organizationId, boards.organizationId))
      .where(tenantFrom("board-link", boards, eq(boards.id, id), eq(member.userId, personId)))
      .limit(1),
  );
  return row && grantAccess(row.organizationId, "board-link");
};

/** A change of its pages or their arrangement: by a person's hand, `versions`' pause job reads it. */
/** An agent's pass on the board, begun or carried on by its write, or over (`null`), under its lock. */
export async function setOpenPass(
  grant: Grant,
  id: string,
  pass: { linkId: string; agent: string } | null,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boards)
    .set(
      pass
        ? // The moment itself, after the version this transaction may have kept before the pass.
          {
            openPassLinkId: pass.linkId,
            openPassAgent: pass.agent,
            openPassAt: sql`clock_timestamp()`,
          }
        : { openPassLinkId: null, openPassAgent: null, openPassAt: null },
    )
    .where(scoped(boards, grant, eq(boards.id, id)));
}

export async function touchBoard(
  grant: Grant,
  id: string,
  byHand: boolean,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boards)
    .set(
      byHand
        ? // The moment itself, not the transaction's start: a version this transaction made first, or one
          // that committed while it waited for the board, does not hold this change.
          { lastChangedAt: sql`now()`, lastHandChangeAt: sql`clock_timestamp()` }
        : { lastChangedAt: sql`now()` },
    )
    .where(scoped(boards, grant, eq(boards.id, id)));
}

/** Marks it archived, or clears the mark: a restore clears it with the entry locked (`archives`). */
export async function setBoardArchived(
  grant: Grant,
  id: string,
  archived: boolean,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boards)
    .set({ archivedAt: archived ? sql`now()` : null, revision: bumpRevision(boards.revision) })
    .where(scoped(boards, grant, eq(boards.id, id)));
}

/** Its pages and their nodes go with it (their keys cascade). */
export async function deleteBoardRow(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx.delete(boards).where(scoped(boards, grant, eq(boards.id, id)));
}

export async function deleteBoardsOfProject(
  grant: Grant,
  projectId: string,
  tx: Executor,
): Promise<void> {
  await tx.delete(boards).where(scoped(boards, grant, eq(boards.projectId, projectId)));
}

// Pages

/** The live pages of some boards, in their tabs' order. */
export async function livePagesOf(
  grant: Grant,
  boardIds: readonly string[],
  tx: Executor = executor(),
): Promise<PageRow[]> {
  if (boardIds.length === 0) return [];
  return tx
    .select(PAGE_COLUMNS)
    .from(boardPages)
    .where(
      scoped(
        boardPages,
        grant,
        inArray(boardPages.boardId, boardIds),
        isNull(boardPages.archivedAt),
      ),
    )
    .orderBy(asc(boardPages.position), asc(boardPages.id));
}

export async function findPage(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<PageRow | null> {
  return oneOrNull(
    tx
      .select(PAGE_COLUMNS)
      .from(boardPages)
      .where(scoped(boardPages, grant, eq(boardPages.id, id)))
      .limit(1),
  );
}

export async function lockPage(grant: Grant, id: string, tx: Executor): Promise<PageRow | null> {
  return oneOrNull(
    locked(
      boardPages,
      tx
        .select(PAGE_COLUMNS)
        .from(boardPages)
        .where(scoped(boardPages, grant, eq(boardPages.id, id), isNull(boardPages.archivedAt)))
        .limit(1),
    ),
  );
}

export async function insertPage(
  grant: Grant,
  values: { id?: string; boardId: string; name: string; position: number },
  tx: Executor,
): Promise<PageRow> {
  return one(
    tx.insert(boardPages).values(scopedValues(grant, values)).returning(PAGE_COLUMNS),
    "the page inserted",
  );
}

/** Makes room for a page at `from`: the live pages from it move one tab right. */
export async function shiftPagesFrom(
  grant: Grant,
  boardId: string,
  from: number,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boardPages)
    .set({ position: sql`${boardPages.position} + 1` })
    .where(
      scoped(
        boardPages,
        grant,
        eq(boardPages.boardId, boardId),
        isNull(boardPages.archivedAt),
        gte(boardPages.position, from),
      ),
    );
}

export async function setPagePosition(
  grant: Grant,
  id: string,
  position: number,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boardPages)
    .set({ position })
    .where(scoped(boardPages, grant, eq(boardPages.id, id)));
}

export async function updatePageRow(
  grant: Grant,
  id: string,
  values: { name?: string; position?: number },
  tx: Executor,
): Promise<void> {
  await tx
    .update(boardPages)
    .set({ ...values, revision: bumpRevision(boardPages.revision) })
    .where(scoped(boardPages, grant, eq(boardPages.id, id)));
}

/** A batch applied: the page's next revision, which orders the batches (BRD-10). */
export async function bumpPage(grant: Grant, id: string, tx: Executor): Promise<number> {
  const row = await one(
    tx
      .update(boardPages)
      .set({ revision: bumpRevision(boardPages.revision) })
      .where(scoped(boardPages, grant, eq(boardPages.id, id)))
      .returning({ revision: boardPages.revision }),
    "the page the batch holds locked",
  );
  return row.revision;
}

export async function setPageArchived(
  grant: Grant,
  id: string,
  archived: boolean,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boardPages)
    .set({ archivedAt: archived ? sql`now()` : null, revision: bumpRevision(boardPages.revision) })
    .where(scoped(boardPages, grant, eq(boardPages.id, id)));
}

/** Its nodes go with it (their key cascades). */
export async function deletePageRow(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx.delete(boardPages).where(scoped(boardPages, grant, eq(boardPages.id, id)));
}

// Nodes

/**
 * Every node of some pages, archived ones included: the service leaves out what they hold. A holder
 * before what it holds (`holdersFirst`).
 */
export async function nodesOf(
  grant: Grant,
  pageIds: readonly string[],
  tx: Executor = executor(),
): Promise<NodeRow[]> {
  if (pageIds.length === 0) return [];
  return tx
    .select(NODE_COLUMNS)
    .from(boardNodes)
    .where(scoped(boardNodes, grant, inArray(boardNodes.pageId, pageIds)))
    .orderBy(asc(boardNodes.kind), asc(boardNodes.depth), asc(boardNodes.id));
}

/** The order that writes a holder before what it holds: an object, of depth 0 anywhere, comes last. */
export function holdersFirst(
  a: Pick<NodeRow, "kind" | "depth">,
  b: Pick<NodeRow, "kind" | "depth">,
): number {
  return Number(a.kind === "object") - Number(b.kind === "object") || a.depth - b.depth;
}

export async function findNode(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<NodeRow | null> {
  return oneOrNull(
    tx
      .select(NODE_COLUMNS)
      .from(boardNodes)
      .where(scoped(boardNodes, grant, eq(boardNodes.id, id)))
      .limit(1),
  );
}

export async function lockNode(grant: Grant, id: string, tx: Executor): Promise<NodeRow | null> {
  return oneOrNull(
    locked(
      boardNodes,
      tx
        .select(NODE_COLUMNS)
        .from(boardNodes)
        .where(scoped(boardNodes, grant, eq(boardNodes.id, id), isNull(boardNodes.archivedAt)))
        .limit(1),
    ),
  );
}

/** A node whole, as a creation, a copy or a version's restore writes it. */
export type NodeValues = Pick<
  NodeRow,
  | "id"
  | "pageId"
  | "kind"
  | "parentId"
  | "depth"
  | "name"
  | "x"
  | "y"
  | "w"
  | "h"
  | "object"
  | "held"
  | "color"
>;

export async function insertNode(
  grant: Grant,
  /** A creation stamps both facets with the batch's revision. */
  values: NodeValues & Pick<NodeRow, "placeChangedIn" | "lookChangedIn">,
  tx: Executor,
): Promise<boolean> {
  // An id taken, in any organization, is answered as taken, never as a conflict naming another's row.
  const made = await tx
    .insert(boardNodes)
    .values(scopedValues(grant, values))
    .onConflictDoNothing({ target: boardNodes.id })
    .returning({ id: boardNodes.id });
  return made.length > 0;
}

/** A copy's nodes, `holdersFirst`, written in a few statements: one holds a holder and what it holds alike. */
export async function insertNodes(
  grant: Grant,
  rows: readonly NodeValues[],
  tx: Executor,
): Promise<void> {
  for (let from = 0; from < rows.length; from += NODES_A_STATEMENT)
    await tx
      .insert(boardNodes)
      .values(rows.slice(from, from + NODES_A_STATEMENT).map((row) => scopedValues(grant, row)));
}

/** Thirteen values a node: well under the 65,535 parameters one statement binds. */
const NODES_A_STATEMENT = 500;

export async function updateNodeRow(
  grant: Grant,
  id: string,
  values: Partial<{
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
    parentId: string | null;
    /** A container moved onto the page or into another takes the kind of its place. */
    kind: "zone" | "section";
    /** Its level moved by as much, in the statement that changes its kind: its shape holds both. */
    depthBy: number;
    object: BoardObject;
    held: BoardHeld | null;
    color: string | null;
  }>,
  tx: Executor,
  // A value its caller passes, never a default: the reflow (`reshapeNodes`) writes through here and
  // stamps nothing.
  stamp?: Stamp,
): Promise<void> {
  const { depthBy, ...set } = values;
  await tx
    .update(boardNodes)
    .set({
      ...set,
      ...(depthBy === undefined ? {} : { depth: sql`${boardNodes.depth} + ${depthBy}` }),
      ...stamp,
      revision: bumpRevision(boardNodes.revision),
    })
    .where(scoped(boardNodes, grant, eq(boardNodes.id, id)));
}

/**
 * Zones and sections moved down or grown around a screen measured taller (`screens`' reflow), each to
 * its new top and height, under the page's lock its caller holds.
 */
export async function reshapeNodes(
  grant: Grant,
  boxes: ReadonlyMap<string, { y: number; h: number }>,
  tx: Executor,
): Promise<void> {
  for (const [id, box] of boxes) await updateNodeRow(grant, id, { y: box.y, h: box.h }, tx);
}

/** A zone or a section moved, or dropped deeper or higher: what it holds, in one statement (BRD-04). */
export async function shiftNodes(
  grant: Grant,
  ids: readonly string[],
  shift: { dx: number; dy: number; depth: number },
  placeChangedIn: number,
  tx: Executor,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(boardNodes)
    .set({
      x: sql`${boardNodes.x} + ${shift.dx}`,
      y: sql`${boardNodes.y} + ${shift.dy}`,
      // An object has no level: its depth is 0 wherever it is held.
      depth: sql`case when ${boardNodes.kind} = 'object' then 0 else ${boardNodes.depth} + ${shift.depth} end`,
      placeChangedIn,
      revision: bumpRevision(boardNodes.revision),
    })
    .where(scoped(boardNodes, grant, inArray(boardNodes.id, ids)));
}

/** Where nodes sent to another page land: by how much they move, and under what, for those named. */
export interface Landing {
  dx: number;
  dy: number;
  depth: number;
  /** Absent for what its own holder carries. */
  under?: { parentId: string | null; kind?: "zone" | "section" };
}

/**
 * Nodes sent to another page of their board (BRD-72), in one statement. Both facets take the revision
 * of the page they land on: a stamp counts the batches of the page a node is on, and one kept from
 * the page it left would set aside every change made here.
 */
export async function sendNodes(
  grant: Grant,
  ids: readonly string[],
  toPageId: string,
  { dx, dy, depth, under }: Landing,
  revision: number,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boardNodes)
    .set({
      pageId: toPageId,
      x: sql`${boardNodes.x} + ${dx}`,
      y: sql`${boardNodes.y} + ${dy}`,
      ...under,
      depth: sql`case when ${boardNodes.kind} = 'object' then 0 else ${boardNodes.depth} + ${depth} end`,
      placeChangedIn: revision,
      lookChangedIn: revision,
      revision: bumpRevision(boardNodes.revision),
    })
    .where(scoped(boardNodes, grant, inArray(boardNodes.id, ids)));
}

/** The published prototypes of sections sent to another page, which show them there. */
export async function sendPublications(
  grant: Grant,
  sectionIds: readonly string[],
  toPageId: string,
  tx: Executor,
): Promise<void> {
  if (sectionIds.length === 0) return;
  await tx
    .update(boardPublications)
    .set({ pageId: toPageId })
    .where(scoped(boardPublications, grant, inArray(boardPublications.sectionId, sectionIds)));
}

export async function setNodeArchived(
  grant: Grant,
  id: string,
  archived: boolean,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boardNodes)
    .set({ archivedAt: archived ? sql`now()` : null, revision: bumpRevision(boardNodes.revision) })
    .where(scoped(boardNodes, grant, eq(boardNodes.id, id)));
}

/**
 * A zone or a section back from the archives: both facets of its row alone stamped with `revision`,
 * what it holds keeping theirs.
 */
export async function stampNode(
  grant: Grant,
  id: string,
  revision: number,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boardNodes)
    .set({ placeChangedIn: revision, lookChangedIn: revision })
    .where(scoped(boardNodes, grant, eq(boardNodes.id, id)));
}

/** An object removed, or an archived zone or section purged: what it holds goes with it (its key cascades). */
export async function deleteNodeRow(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx.delete(boardNodes).where(scoped(boardNodes, grant, eq(boardNodes.id, id)));
}

export type PreviewNodeRow = Pick<
  NodeRow,
  "id" | "pageId" | "kind" | "depth" | "x" | "y" | "w" | "h" | "color"
>;

/**
 * PRJ-08: the live nodes of some pages a card previews, neither they nor what holds them archived,
 * `BOARD_LIMITS.previewNodes` a page at most by depth, counted in the statement, their drawing left out.
 */
export async function previewNodesOf(
  grant: Grant,
  pageIds: readonly string[],
  tx: Executor = executor(),
): Promise<PreviewNodeRow[]> {
  if (pageIds.length === 0) return [];
  // What an archived zone or section holds is hidden, however deep: said a level at a time, each a
  // look-up in the set of the one above. A join, and a recursion is one, compares every node with
  // every other while the table's statistics are young, for minutes on a project of large boards.
  const holders = tx.$with("holders").as(
    tx
      .select({
        id: boardNodes.id,
        parentId: boardNodes.parentId,
        archivedAt: boardNodes.archivedAt,
      })
      .from(boardNodes)
      .where(
        scoped(
          boardNodes,
          grant,
          inArray(boardNodes.pageId, pageIds),
          ne(boardNodes.kind, "object"),
        ),
      ),
  );
  const hiding = (where: SQL | undefined) =>
    tx.select({ id: holders.id }).from(holders).where(where);
  let hidden = hiding(isNotNull(holders.archivedAt));
  for (let depth = 0; depth < BOARD_LIMITS.maxDepth; depth += 1)
    hidden = hiding(or(isNotNull(holders.archivedAt), inArray(holders.parentId, hidden)));
  const ranked = tx
    .select({
      id: boardNodes.id,
      pageId: boardNodes.pageId,
      kind: boardNodes.kind,
      depth: boardNodes.depth,
      x: boardNodes.x,
      y: boardNodes.y,
      w: boardNodes.w,
      h: boardNodes.h,
      color: boardNodes.color,
      rank: sql<number>`row_number() over (partition by ${boardNodes.pageId} order by ${boardNodes.depth}, ${boardNodes.id})`
        .mapWith(Number)
        .as("rank"),
    })
    .from(boardNodes)
    .where(
      scoped(
        boardNodes,
        grant,
        inArray(boardNodes.pageId, pageIds),
        isNull(boardNodes.archivedAt),
        or(isNull(boardNodes.parentId), notInArray(boardNodes.parentId, hidden)),
      ),
    )
    .as("ranked");
  return tx
    .with(holders)
    .select({
      id: ranked.id,
      pageId: ranked.pageId,
      kind: ranked.kind,
      depth: ranked.depth,
      x: ranked.x,
      y: ranked.y,
      w: ranked.w,
      h: ranked.h,
      color: ranked.color,
    })
    .from(ranked)
    .where(lte(ranked.rank, BOARD_LIMITS.previewNodes))
    .orderBy(asc(ranked.pageId), asc(ranked.depth), asc(ranked.id));
}

/** The board each page of `ids` sits on, archived or not: `live`'s filter places a change by it. */
export async function pageBoardsOf(
  grant: Grant,
  ids: readonly string[],
): Promise<{ id: string; boardId: string }[]> {
  if (ids.length === 0) return [];
  return executor()
    .select({ id: boardPages.id, boardId: boardPages.boardId })
    .from(boardPages)
    .where(scoped(boardPages, grant, inArray(boardPages.id, [...ids])));
}

/** The page each node of `ids` sits on. */
export async function nodePagesOf(
  grant: Grant,
  ids: readonly string[],
): Promise<{ id: string; pageId: string }[]> {
  if (ids.length === 0) return [];
  return executor()
    .select({ id: boardNodes.id, pageId: boardNodes.pageId })
    .from(boardNodes)
    .where(scoped(boardNodes, grant, inArray(boardNodes.id, [...ids])));
}

/**
 * The keys a board's image objects name, a video's with its image's: on its live pages alone (what
 * counts in the bounds), or on any page, archived ones included (what a restore can bring back).
 */
export async function imageKeysOf(
  grant: Grant,
  boardId: string,
  pages: "live" | "any",
  tx: Executor = executor(),
): Promise<Set<string>> {
  const rows = await tx
    .selectDistinct({
      fileKey: sql<string>`${boardNodes.object}->>'fileKey'`,
      videoKey: sql<string | null>`${boardNodes.object}->'video'->>'fileKey'`,
    })
    .from(boardNodes)
    .innerJoin(boardPages, eq(boardPages.id, boardNodes.pageId))
    .where(
      scoped(
        boardNodes,
        grant,
        eq(boardPages.boardId, boardId),
        eq(boardNodes.kind, "object"),
        sql`${boardNodes.object}->>'kind' = 'image'`,
        pages === "live" ? isNull(boardPages.archivedAt) : undefined,
      ),
    );
  return new Set(
    rows.flatMap((row) => (row.videoKey ? [row.fileKey, row.videoKey] : [row.fileKey])),
  );
}

/** A page as a version held it, written back: made anew when it is gone, shown again when archived. */
export async function restorePageRow(
  grant: Grant,
  values: { id: string; boardId: string; name: string; position: number },
  tx: Executor,
): Promise<void> {
  await tx
    .insert(boardPages)
    .values(scopedValues(grant, values))
    .onConflictDoUpdate({
      target: boardPages.id,
      set: {
        name: values.name,
        position: values.position,
        archivedAt: null,
        revision: bumpRevision(boardPages.revision),
      },
      setWhere: eq(boardPages.organizationId, grant.organizationId),
    });
}

/**
 * What a version's restore leaves on another page than the zone or section that held it, brought back
 * by it to `pageId`: it stays on its page, held by nothing there.
 */
export async function releaseAcrossPages(
  grant: Grant,
  holderIds: readonly string[],
  pageId: string,
  tx: Executor,
): Promise<void> {
  if (holderIds.length === 0) return;
  await tx
    .update(boardNodes)
    .set({ parentId: null, revision: bumpRevision(boardNodes.revision) })
    .where(
      scoped(
        boardNodes,
        grant,
        inArray(boardNodes.parentId, [...holderIds]),
        ne(boardNodes.pageId, pageId),
      ),
    );
}

/** The nodes a version's restore removes: what each holds goes with it (its key cascades). */
export async function deleteNodeRows(
  grant: Grant,
  ids: readonly string[],
  tx: Executor,
): Promise<void> {
  if (ids.length === 0) return;
  await tx.delete(boardNodes).where(scoped(boardNodes, grant, inArray(boardNodes.id, [...ids])));
}

/** A node as a version held it, written back whole: its page, its parent, its level, its look. */
export async function restoreNodeRow(
  grant: Grant,
  values: NodeValues,
  stamp: number,
  tx: Executor,
): Promise<void> {
  const { id, ...rest } = values;
  await tx
    .insert(boardNodes)
    .values(scopedValues(grant, { ...values, placeChangedIn: stamp, lookChangedIn: stamp }))
    .onConflictDoUpdate({
      target: boardNodes.id,
      set: {
        ...rest,
        archivedAt: null,
        placeChangedIn: stamp,
        lookChangedIn: stamp,
        revision: bumpRevision(boardNodes.revision),
      },
      setWhere: eq(boardNodes.organizationId, grant.organizationId),
    });
}

export type ContainerRow = Pick<
  NodeRow,
  "id" | "pageId" | "parentId" | "name" | "x" | "y" | "archivedAt"
>;

/** The zones and sections of some pages, archived ones included, without a page's thousands of objects. */
export async function containersOf(
  grant: Grant,
  pageIds: readonly string[],
  tx: Executor = executor(),
): Promise<ContainerRow[]> {
  if (pageIds.length === 0) return [];
  return tx
    .select({
      id: boardNodes.id,
      pageId: boardNodes.pageId,
      parentId: boardNodes.parentId,
      name: boardNodes.name,
      x: boardNodes.x,
      y: boardNodes.y,
      archivedAt: boardNodes.archivedAt,
    })
    .from(boardNodes)
    .where(
      scoped(boardNodes, grant, inArray(boardNodes.pageId, pageIds), ne(boardNodes.kind, "object")),
    );
}

// Published prototypes

const PUBLICATION_COLUMNS = {
  id: boardPublications.id,
  boardId: boardPublications.boardId,
  pageId: boardPublications.pageId,
  sectionId: boardPublications.sectionId,
  startScreenId: boardPublications.startScreenId,
  name: boardPublications.name,
  device: boardPublications.device,
  token: boardPublications.token,
  createdAt: boardPublications.createdAt,
};
export type PublicationRow = {
  id: string;
  boardId: string;
  pageId: string;
  sectionId: string | null;
  startScreenId: string | null;
  name: string;
  device: PublicationDevice;
  token: string;
  createdAt: Date;
};

/** A board's published prototypes, the first made first. */
export async function publicationsOf(
  grant: Grant,
  boardId: string,
  tx: Executor = executor(),
): Promise<PublicationRow[]> {
  return tx
    .select(PUBLICATION_COLUMNS)
    .from(boardPublications)
    .where(scoped(boardPublications, grant, eq(boardPublications.boardId, boardId)))
    .orderBy(...oldestFirst(boardPublications.createdAt, boardPublications.id));
}

export async function findPublication(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<PublicationRow | null> {
  return oneOrNull(
    tx
      .select(PUBLICATION_COLUMNS)
      .from(boardPublications)
      .where(scoped(boardPublications, grant, eq(boardPublications.id, id)))
      .limit(1),
  );
}

/**
 * BRD-71: the published prototype a token names, its board and its page live, in a live
 * organization, with the grant that reads it.
 */
export async function publicationByToken(
  token: string,
): Promise<{ publication: PublicationRow; projectId: string; grant: Grant } | null> {
  const row = await oneOrNull(
    executor()
      .select({
        ...PUBLICATION_COLUMNS,
        organizationId: boardPublications.organizationId,
        projectId: boards.projectId,
      })
      .from(boardPublications)
      .innerJoin(boards, eq(boards.id, boardPublications.boardId))
      .innerJoin(boardPages, eq(boardPages.id, boardPublications.pageId))
      .where(
        tenantFrom(
          "board-publication",
          boardPublications,
          eq(boardPublications.token, token),
          isNull(boards.archivedAt),
          isNull(boardPages.archivedAt),
        ),
      )
      .limit(1),
  );
  if (!row) return null;
  const { organizationId, projectId, ...publication } = row;
  return { publication, projectId, grant: grantAccess(organizationId, "board-publication") };
}

export async function insertPublication(
  grant: Grant,
  values: Omit<PublicationRow, "id" | "createdAt"> & { createdByUserId: string },
  tx: Executor,
): Promise<PublicationRow> {
  return one(
    tx.insert(boardPublications).values(scopedValues(grant, values)).returning(PUBLICATION_COLUMNS),
    "the publication inserted",
  );
}

/** `null` once another cut it. */
export async function updatePublicationRow(
  grant: Grant,
  id: string,
  values: Partial<Pick<PublicationRow, "name" | "startScreenId" | "device">>,
  tx: Executor,
): Promise<PublicationRow | null> {
  return oneOrNull(
    tx
      .update(boardPublications)
      .set({ ...values, updatedAt: sql`now()` })
      .where(scoped(boardPublications, grant, eq(boardPublications.id, id)))
      .returning(PUBLICATION_COLUMNS),
  );
}

export async function deletePublicationRow(
  grant: Grant,
  id: string,
  tx: Executor,
): Promise<PublicationRow | null> {
  return oneOrNull(
    tx
      .delete(boardPublications)
      .where(scoped(boardPublications, grant, eq(boardPublications.id, id)))
      .returning(PUBLICATION_COLUMNS),
  );
}

/** The name of each page of `ids`, archived or not. */
export async function pageNamesOf(
  grant: Grant,
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<Pick<PageRow, "id" | "name" | "archivedAt">[]> {
  if (ids.length === 0) return [];
  return tx
    .select({ id: boardPages.id, name: boardPages.name, archivedAt: boardPages.archivedAt })
    .from(boardPages)
    .where(scoped(boardPages, grant, inArray(boardPages.id, [...ids])));
}
