import type { AuditAction } from "@app/types";
import type { BoardOutlineDTO, VariablesDTO } from "@app/types/modules/screens/dto";
import { DAY } from "@app/utils/time";
import { notFound } from "../../../common/errors";
import type { Grant } from "../../../db/tenant";
import { boardAccessesOf } from "../../access";
import { archivedOfBoard } from "../../archives";
import { entriesSince, settledMoment } from "../../audit";
import { type Caller, reachOf } from "../../auth";
import { liveBoardsOf, livePagesOf, nodesOf, requireBoard } from "../../boards";
import { projectTarget } from "../../projects";
import { boardFileUrl } from "../addresses";
import { knownLoads, presentOf, shownBy } from "../html";
import { assetsOfProject, findVariables, partsOfBoard, screensOfBoard } from "../queries";
import { readFile, tokenOf } from "./common";
import { brokenIn, linkedBy, loadsWithParts } from "./loads";

type Changes = NonNullable<BoardOutlineDTO["changes"]>;

/** Past either, what changed is no shorter to say than the whole. */
const CHANGES_WITHIN = 30 * DAY;
const CHANGES_AT_MOST = 2_000;

/** What brings back rows no entry names one by one: what changed is then not told, the whole is read. */
const RESTORES: readonly AuditAction[] = ["version.restored", "archive_entry.restored"];

/** What changed on a board since a moment, read in the audit log, which each write enters. */
async function changesOf(
  grant: Grant,
  since: Date,
  board: {
    id: string;
    projectId: string;
    pages: readonly { id: string }[];
    screens: readonly { id: string; path: string }[];
  },
): Promise<Changes | null> {
  if (Date.now() - since.getTime() > CHANGES_WITHIN) return null;
  const pathOf = new Map(board.screens.map((screen) => [screen.id, screen.path]));
  const pageIds = new Set(board.pages.map((page) => page.id));
  const targetIds = [board.id, board.projectId, ...pageIds, ...pathOf.keys()];
  const [entries, removed] = await Promise.all([
    entriesSince(grant, since, { targetIds, actions: RESTORES }, CHANGES_AT_MOST),
    archivedOfBoard(grant, board.id, since),
  ]);
  if (entries.length === CHANGES_AT_MOST) return null;
  if (entries.some((entry) => RESTORES.some((action) => action === entry.action))) return null;
  const pages = new Set<string>();
  const screens = new Set<string>();
  const files = { "part.written": new Set<string>(), "asset.written": new Set<string>() };
  let variables = false;
  for (const { action, targetId, metadata } of entries) {
    if (action === "variables.written") variables = true;
    else if (action === "part.written" || action === "asset.written") {
      const { path } = metadata as { path?: unknown };
      if (typeof path === "string") files[action].add(path);
    } else if (targetId && pageIds.has(targetId)) pages.add(targetId);
    else {
      const path = targetId ? pathOf.get(targetId) : undefined;
      if (path) screens.add(path);
    }
  }
  return {
    pages: [...pages],
    screens: [...screens].sort(),
    parts: [...files["part.written"]].sort(),
    assets: [...files["asset.written"]].sort(),
    variables,
    removed,
  };
}

/**
 * A board's outline, what its synced folder holds and its `PLAN.md` says: each shown screen, by page in the board's order, with the
 * zones and sections holding it; each part and the screens including it; the project's sheet's
 * hash; its assets at the board's signed address, since no route reads an asset. A person's too.
 */
export async function boardOutline(
  caller: Caller,
  boardId: string,
  since?: string,
): Promise<BoardOutlineDTO> {
  const { grant } = caller;
  const { board, access } = await requireBoard(caller, boardId, "view");
  // Before any row is read: a write the rows miss is then after it.
  const asOf = await settledMoment();
  const pages = await livePagesOf(grant, [boardId]);
  const [rows, nodes, parts, sheet, assets] = await Promise.all([
    screensOfBoard(grant, boardId),
    nodesOf(
      grant,
      pages.map((page) => page.id),
    ),
    partsOfBoard(grant, boardId),
    findVariables(grant, board.projectId),
    assetsOfProject(grant, board.projectId),
  ]);
  const pageOf = new Map(pages.map((page, order) => [page.id, { name: page.name, order }]));
  const nodeOf = new Map(nodes.filter((node) => !node.archivedAt).map((node) => [node.id, node]));
  const holders = (id: string | null): string[] => {
    const names: string[] = [];
    // Bounded by the nodes themselves, so a cycle in rows cannot hold the read.
    for (let node = id ? nodeOf.get(id) : undefined; node && names.length < nodeOf.size; ) {
      names.unshift(node.name);
      node = node.parentId ? nodeOf.get(node.parentId) : undefined;
    }
    return names;
  };
  const shown = rows
    .filter((row) => pageOf.has(row.pageId))
    .sort((a, b) => (pageOf.get(a.pageId)?.order ?? 0) - (pageOf.get(b.pageId)?.order ?? 0));
  const held = new Set(parts.map((part) => part.path));
  const partsShown = shownBy(parts);
  const partsOfScreen = new Map(shown.map((row) => [row.id, partsShown(row.parts)]));
  const linked = linkedBy(parts);
  const paths = new Set(shown.map((row) => row.path));
  const names = new Set(assets.map((asset) => asset.name));
  const token = tokenOf(grant, board);
  const loaded = loadsWithParts({ screens: shown, parts });
  const unread = loaded.includes(null);
  const used = new Set(loaded.flatMap((paths) => [...(paths ?? [])]));
  // The sheet's own images are the board's once a screen loads it; not read yet, they are not known.
  const ofSheet = sheet && (unread || used.has("variables.css")) ? knownLoads(sheet) : [];
  for (const path of used.has("variables.css") ? (ofSheet ?? []) : []) used.add(path);
  const usedOf = (path: string) => used.has(path) || (unread || ofSheet === null ? null : false);
  return {
    boardId: board.id,
    projectId: board.projectId,
    name: board.name,
    screens: shown.map((row) => ({
      id: row.id,
      path: row.path,
      title: row.title,
      pageId: row.pageId,
      page: pageOf.get(row.pageId)?.name ?? "",
      sections: holders(row.parentNodeId),
      sha256: row.fileSha256,
      warnings: [...presentOf(row.warnings, names, sheet !== null), ...row.drawnWarnings],
      // BRD-66: told to who may edit alone.
      faults:
        access === "edit"
          ? [...row.drawnFaults, ...brokenIn(linked(row).filter((path) => !paths.has(path)))]
          : [],
      missingParts: (partsOfScreen.get(row.id) ?? []).filter((path) => !held.has(path)),
      writtenByAgent: row.writtenByAgentLinkId !== null,
    })),
    parts: parts.map((part) => ({
      path: part.path,
      sha256: part.fileSha256,
      usedBy: shown
        .filter((row) => partsOfScreen.get(row.id)?.includes(part.path))
        .map((row) => row.path),
    })),
    variables: { path: "variables.css", sha256: sheet?.fileSha256 ?? null },
    assets: assets.map((asset) => ({
      path: `assets/${asset.name}`,
      sha256: asset.fileSha256,
      size: asset.sizeBytes,
      url: boardFileUrl(token, `assets/${asset.name}`),
      used: usedOf(`assets/${asset.name}`),
    })),
    asOf: asOf.toISOString(),
    changes: since
      ? await changesOf(grant, new Date(since), {
          id: board.id,
          projectId: board.projectId,
          pages,
          screens: shown,
        })
      : null,
  };
}

/**
 * A project's variables sheet: read by who views the project, or any of its live boards, whose
 * screens link it under the board's address anyway (§2.5), a link scoped to a board included.
 */
export async function readVariables(
  caller: Caller,
  projectId: string,
  /** What the last other writer left, as this one's first write replaced it. */
  previous = false,
): Promise<VariablesDTO> {
  const { grant } = caller;
  const gone = () => notFound("No such project", "PROJECT_NOT_FOUND");
  const project = await projectTarget(grant, projectId);
  if (!project || project.archived) throw gone();
  if (!(await viewsProjectOrABoard(caller, projectId))) throw gone();
  const sheet = await findVariables(grant, projectId);
  const key = previous ? sheet?.previousFileKey : sheet?.fileKey;
  if (!sheet || !key) return { path: "variables.css", css: "", sha256: null };
  const bytes = await readFile(grant, "screens.variables", key);
  const sha256 = previous
    ? new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
    : sheet.fileSha256;
  return { path: "variables.css", css: new TextDecoder().decode(bytes), sha256 };
}

/** The project's access and each live board's, read at once (`boardAccessesOf`). */
async function viewsProjectOrABoard(caller: Caller, projectId: string): Promise<boolean> {
  const boards = await liveBoardsOf(caller.grant, [projectId]);
  const found = await boardAccessesOf(caller.grant, reachOf(caller), [projectId], boards);
  if (found.projects.get(projectId)) return true;
  return [...found.boards.values()].some((access) => access !== null);
}
