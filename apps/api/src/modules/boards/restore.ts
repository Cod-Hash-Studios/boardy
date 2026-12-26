import type { Executor, Grant } from "../../db/tenant";
import { archiveSubject, forgetArchived } from "../archives";
import {
  type BoardRow,
  deleteNodeRows,
  holdersFirst,
  livePagesOf,
  lockPage,
  type NodeRow,
  type NodeValues,
  nodesOf,
  releaseAcrossPages,
  restoreNodeRow,
  restorePageRow,
  setNodeArchived,
  setPageArchived,
  touchBoard,
} from "./queries";
import { shownNodesOf } from "./service";

/** A page as a version holds it: its name and its tab's place. */
export interface ArrangedPage {
  id: string;
  name: string;
  position: number;
}

/** A zone, a section or an object as a version holds it, whole. */
export type ArrangedNode = Omit<NodeValues, "held"> & {
  /** Absent from a version made before a section had any. */
  held?: NodeValues["held"];
};

/**
 * `versions`' restore (HIS-04), in its transaction, which holds the board: the board's pages and
 * what each holds but its screens, back as a version held them. A page the version lacks goes to the
 * archives with its entry; a zone, a section or an object it lacks is removed, the version the
 * restore made first keeping it; what it brings back leaves the archives. Every page is locked, in
 * the order of their ids, so a batch written meanwhile waits and lands on the restored state.
 * Answers the revision each page takes.
 */
export async function restoreArrangement(
  grant: Grant,
  deletedByUserId: string,
  board: BoardRow,
  pages: readonly ArrangedPage[],
  nodes: readonly ArrangedNode[],
  tx: Executor,
): Promise<ReadonlyMap<string, number>> {
  const live = await livePagesOf(grant, [board.id], tx);
  const kept = new Set(pages.map((page) => page.id));
  const stamps = new Map<string, number>();
  for (const id of [...new Set([...live.map((page) => page.id), ...kept])].sort()) {
    const row = await lockPage(grant, id, tx);
    // Its nodes are stamped with the revision the page takes: a batch read before the restore is
    // judged against it.
    stamps.set(id, (row?.revision ?? 0) + 1);
  }
  // What the board shows now, which the version the restore made first keeps: read before it changes.
  const shown = await shownNodesOf(
    grant,
    live.map((page) => page.id).filter((id) => kept.has(id)),
    tx,
  );
  for (const page of live) {
    if (kept.has(page.id)) continue;
    await setPageArchived(grant, page.id, true, tx);
    await archiveSubject(
      grant,
      deletedByUserId,
      {
        kind: "page",
        subjectId: page.id,
        label: page.name,
        place: { kind: "board", name: board.name },
        holds: null,
        within: { projectId: board.projectId, boardId: board.id },
      },
      tx,
    );
  }
  for (const page of pages) await restorePageRow(grant, { ...page, boardId: board.id }, tx);
  // Holders first: what one holds names it by a key.
  for (const node of [...nodes].sort(holdersFirst)) {
    if (!kept.has(node.pageId)) continue;
    await restoreNodeRow(
      grant,
      { ...node, held: node.held ?? null },
      stamps.get(node.pageId) ?? 1,
      tx,
    );
  }
  // A section sent to another page since (BRD-72) comes back alone: what was put in it there stays.
  for (const { id: pageId } of pages) {
    const holders = nodes.filter((node) => node.pageId === pageId && node.kind !== "object");
    await releaseAcrossPages(
      grant,
      holders.map((node) => node.id),
      pageId,
      tx,
    );
  }
  const back = new Set(nodes.map((node) => node.id));
  await removeNodes(
    grant,
    deletedByUserId,
    board,
    shown.filter((node) => !back.has(node.id)),
    tx,
  );
  await forgetArchived(grant, [...kept, ...nodes.map((node) => node.id)], tx);
  await touchBoard(grant, board.id, true, tx);
  return stamps;
}

/**
 * The nodes shown that a version lacks, removed with what they hold. A zone or a section one of whose
 * own waits in the archives goes there instead, whole: deleting it would take that one along, and
 * neither the version made first nor any entry would give it back.
 */
async function removeNodes(
  grant: Grant,
  deletedByUserId: string,
  board: BoardRow,
  lacking: readonly NodeRow[],
  tx: Executor,
): Promise<void> {
  const removed = new Set(lacking.map((node) => node.id));
  const rows = await nodesOf(grant, [...new Set(lacking.map((node) => node.pageId))], tx);
  const holdArchived = new Set<string>();
  // The deepest first: what one of its own holds, a zone holds too.
  for (const node of [...rows].reverse())
    if (node.parentId && (!removed.has(node.id) || holdArchived.has(node.id)))
      holdArchived.add(node.parentId);
  const gone: string[] = [];
  for (const node of rows) {
    if (!removed.has(node.id) || (node.parentId && removed.has(node.parentId))) continue;
    if (!holdArchived.has(node.id)) {
      gone.push(node.id);
      continue;
    }
    await setNodeArchived(grant, node.id, true, tx);
    await archiveSubject(
      grant,
      deletedByUserId,
      {
        kind: node.kind === "zone" ? "zone" : "section",
        subjectId: node.id,
        label: node.name,
        place: { kind: "board", name: board.name },
        holds: null,
        within: { projectId: board.projectId, boardId: board.id, pageId: node.pageId },
      },
      tx,
    );
  }
  await deleteNodeRows(grant, gone, tx);
}
