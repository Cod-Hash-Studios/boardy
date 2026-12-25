import type {
  RestoredDTO,
  VersionDetailDTO,
  VersionDTO,
  VersionScreenDTO,
} from "@app/types/modules/versions/dto";
import type { VersionKind } from "@app/types/modules/versions/enums";
import type { DeliverInput } from "@app/types/modules/versions/inputs";
import { VERSION_LIMITS } from "@app/types/modules/versions/limits";
import { DAY, MINUTE } from "@app/utils/time";
import { AppError, notFound } from "../../common/errors";
import { type Executor, type Grant, type Tx, withTransaction } from "../../db/tenant";
import type { ArchiveSubscriber } from "../archives";
import { recordAudit } from "../audit";
import { type Caller, requireCapability } from "../auth";
import {
  type BoardRow,
  type BoardWrite,
  boardGone,
  holdBoard,
  livePagesOf,
  lockBoard,
  pageContentHook,
  requireBoard,
  restoreArrangement,
  setOpenPass,
  shownNodesOf,
} from "../boards";
import {
  holdBoardImages,
  holdFiles,
  knownLoads,
  partsOfBoard,
  releaseFiles,
  restoreBoardParts,
  restoreBoardScreens,
  screensOfBoard,
  screensOfSection,
  sheetOf,
  shownBy,
} from "../screens";
import { type Baseline, carriedOn, filesOf, stateOf } from "./delivery";
import { toVersionDTO } from "./mappers";
import {
  deleteExpiredVersions,
  erasedOf,
  findBaseline,
  findVersion,
  insertErasure,
  insertVersion,
  latestVersion,
  letDeliveriesGo,
  versionsOfBoard,
} from "./queries";
import { neededToReturn, screensChanged, type VersionSnapshot, without } from "./snapshot";

const versionGone = () => notFound("No such version", "VERSION_NOT_FOUND");

/** The board as it stands: its live pages, what each shows, each screen and each part with its file. */
async function capture(grant: Grant, boardId: string, tx: Executor): Promise<VersionSnapshot> {
  const pages = await livePagesOf(grant, [boardId], tx);
  const nodes = await shownNodesOf(
    grant,
    pages.map((page) => page.id),
    tx,
  );
  const screens = await screensOfBoard(grant, boardId, tx);
  const parts = await partsOfBoard(grant, boardId, undefined, tx);
  return {
    pages: pages.map(({ id, name, position }) => ({ id, name, position })),
    nodes: nodes.map((node) => ({
      id: node.id,
      pageId: node.pageId,
      kind: node.kind,
      parentId: node.parentId,
      depth: node.depth,
      name: node.name,
      x: node.x,
      y: node.y,
      w: node.w,
      h: node.h,
      object: node.object,
      held: node.held,
      color: node.color,
    })),
    screens: screens.map((row) => ({
      id: row.id,
      pageId: row.pageId,
      parentId: row.parentNodeId,
      held: row.held,
      title: row.title,
      path: row.path,
      fileKey: row.fileKey,
      sha256: row.fileSha256,
      sizeBytes: row.sizeBytes,
      parts: row.parts,
      x: row.x,
      y: row.y,
      w: row.w,
      h: row.h,
      frameH: row.frameH,
    })),
    parts: parts.map((part) => ({
      path: part.path,
      fileKey: part.fileKey,
      sha256: part.fileSha256,
      sizeBytes: part.sizeBytes,
    })),
  };
}

const inAutomaticDays = () => new Date(Date.now() + VERSION_LIMITS.automaticDays * DAY);

/**
 * The board's state now, kept as a version (HIS-01): its files are held while it lives, and the
 * board's automatic versions past their days leave with it, their files released. Called in the
 * transaction of what makes it: a name given, a restore, a change by hand after a pause, a pass's end.
 */
export async function makeVersion(
  grant: Grant,
  boardId: string,
  made: {
    kind: VersionKind;
    name?: string;
    madeByUserId: string | null;
    agent?: { linkId: string; name: string };
    /** When the board was left as it is, for what is kept later than that. */
    at?: Date;
    /** A delivery's: what it carries on, from the board as it stands. */
    baseline?: (now: VersionSnapshot) => Baseline;
  },
  tx: Tx,
): Promise<string> {
  const now = await capture(grant, boardId, tx);
  const baseline = made.baseline?.(now);
  const snapshot = baseline ? { ...now, baseline } : now;
  const before = await latestVersion(grant, boardId, tx);
  const id = await insertVersion(
    grant,
    {
      boardId,
      kind: made.kind,
      name: made.name ?? null,
      madeByUserId: made.madeByUserId,
      agentLinkId: made.agent?.linkId ?? null,
      agentName: made.agent?.name ?? null,
      snapshot,
      screensChanged: screensChanged(before?.snapshot ?? null, snapshot),
      // A named version stays as long as its board (HIS-03), the newest delivery too (HIS-08).
      expiresAt: made.kind === "named" || made.kind === "delivered" ? null : inAutomaticDays(),
      ...(made.at && { createdAt: made.at }),
    },
    tx,
  );
  // Its screens' and its parts' files, and the images its objects name: none leaves the store while it lives.
  await holdFiles(
    grant,
    id,
    [
      ...new Set([
        ...[...now.screens, ...(now.parts ?? [])].map((file) => file.fileKey),
        ...(baseline ? filesOf(baseline) : []),
      ]),
    ],
    tx,
  );
  await holdBoardImages(grant, id, boardId, tx);
  for (const expired of await deleteExpiredVersions(grant, boardId, tx))
    await releaseFiles(grant, expired, tx);
  return id;
}

/** The changes by hand no version holds yet, kept once a pause passed since the last of them. */
async function keepHandChanges(grant: Grant, board: BoardRow, tx: Tx) {
  const last = board.lastHandChangeAt;
  if (!last || Date.now() - last.getTime() < VERSION_LIMITS.pauseMinutes * MINUTE) return;
  const latest = await livingVersion(grant, board.id, tx);
  if (latest && latest.createdAt > last) return;
  await makeVersion(grant, board.id, { kind: "pause", madeByUserId: null }, tx);
}

/**
 * What an agent's pass is about to write over, kept first unless the latest living version holds it: a
 * change by hand since, or a file it lacks. The second covers a copy no version holds yet, a version
 * made before parts were kept, and a board left alone until its last version expired.
 */
async function keepBeforePass(grant: Grant, board: BoardRow, tx: Tx) {
  const latest = await livingVersion(grant, board.id, tx);
  const last = board.lastHandChangeAt;
  if (!last || (latest && latest.createdAt > last)) {
    const held = new Set(
      [...(latest?.snapshot.screens ?? []), ...(latest?.snapshot.parts ?? [])].map(
        (file) => file.sha256,
      ),
    );
    const shown = [
      ...(await screensOfBoard(grant, board.id, tx)),
      ...(await partsOfBoard(grant, board.id, undefined, tx)),
    ];
    if (shown.every((file) => held.has(file.fileSha256))) return;
  }
  await makeVersion(grant, board.id, { kind: "pause", madeByUserId: null }, tx);
}

/** The latest version a restore still reaches: an expired one keeps nothing. */
async function livingVersion(grant: Grant, boardId: string, tx: Tx) {
  const latest = await latestVersion(grant, boardId, tx);
  return latest?.expiresAt && latest.expiresAt.getTime() <= Date.now() ? null : latest;
}

/** A pass no write of its link carried on for its idle minutes: over, whoever looks or writes next. */
const passIdle = (board: Pick<BoardRow, "openPassAt">) =>
  board.openPassAt !== null &&
  Date.now() - board.openPassAt.getTime() >= VERSION_LIMITS.passIdleMinutes * MINUTE;

/** AGT-09: the pass under way is over, and what it left is one version, named by its agent and of its last write. */
async function closePass(grant: Grant, board: BoardRow, tx: Tx): Promise<boolean> {
  if (!board.openPassLinkId || !board.openPassAgent || !board.openPassAt) return false;
  await makeVersion(
    grant,
    board.id,
    {
      kind: "pass",
      madeByUserId: null,
      agent: { linkId: board.openPassLinkId, name: board.openPassAgent },
      // A `Date` drops the microseconds: rounded up, it stays after what was kept as the pass began.
      at: new Date(board.openPassAt.getTime() + 1),
    },
    tx,
  );
  await setOpenPass(grant, board.id, null, tx);
  return true;
}

/**
 * `boards`' `boardWriteHook`, filled here (HIS-01, AGT-09): told under the board's lock, before a
 * write of what it shows is applied.
 * - A pass under way that this write does not carry on is over: a person's change, another link's
 *   write, its own link's after its idle minutes. What it left is kept as one version.
 * - An agent's write begins a pass or carries its own on. Before a pass begins, what no living version
 *   holds is kept, so restoring that version undoes the pass alone.
 * - A person's change keeps what a pause left, once half an hour passed since the last by hand with
 *   no version made since.
 */
export const keepBeforeWrite: BoardWrite = async ({ grant, agent }, board, tx) => {
  const carriedOn = agent?.linkId === board.openPassLinkId && !passIdle(board);
  if (!carriedOn && !(await closePass(grant, board, tx))) {
    if (agent) await keepBeforePass(grant, board, tx);
    else await keepHandChanges(grant, board, tx);
  }
  if (agent) await setOpenPass(grant, board.id, { linkId: agent.linkId, agent: agent.name }, tx);
};

/**
 * HIS-01, HIS-07: a board's history, the newest first, for who may look at it. A pass left idle is
 * over once someone looks (AGT-09): kept first, under the board's lock, so it is listed.
 */
export async function listVersions(caller: Caller, boardId: string): Promise<VersionDTO[]> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  if (passIdle(board)) {
    await withTransaction(async (tx) => {
      const held = await lockBoard(grant, boardId, tx);
      if (held && passIdle(held)) await closePass(grant, held, tx);
    });
  }
  return (await versionsOfBoard(grant, boardId)).map(toVersionDTO);
}

/**
 * HIS-02: a version looked at, its page as it was, read-only. A screen still showing the same file
 * is shown as the board shows it now; one rewritten since, or gone from the board, has its frame
 * alone, marked so.
 */
export async function getVersion(
  caller: Caller,
  id: string,
  pageId: string | undefined,
): Promise<VersionDetailDTO> {
  const { grant } = caller;
  const row = await findVersion(grant, id);
  if (!row) throw versionGone();
  await requireBoard(caller, row.boardId, "view", versionGone);
  const snapshot = without(row.snapshot, await erasedOf(grant, row.boardId));
  const pages = [...snapshot.pages].sort((a, b) => a.position - b.position);
  const page = pages.find((one) => one.id === pageId) ?? pages[0];
  if (!page) throw versionGone();
  const shown = new Map(
    (await screensOfBoard(grant, row.boardId)).map((screen) => [screen.id, screen]),
  );
  const livePages = [...new Set([...shown.values()].map((screen) => screen.pageId))];
  const places = new Map(
    [...(await pageContentHook.get().read(grant, livePages)).values()]
      .flatMap((page) => page.screens)
      .map((place) => [place.id, place]),
  );
  const screens = snapshot.screens
    .filter((screen) => screen.pageId === page.id)
    .map((screen): VersionScreenDTO => {
      const now = shown.get(screen.id);
      const same = now?.fileSha256 === screen.sha256;
      const place = same ? places.get(screen.id) : undefined;
      return {
        id: screen.id,
        parentId: screen.parentId,
        ...screen.held,
        title: screen.title,
        x: screen.x,
        y: screen.y,
        w: screen.w,
        h: screen.h,
        state: same ? "same" : now ? "changed" : "gone",
        url: place?.url ?? null,
        imageUrl: place?.imageUrl ?? null,
        imageW: place?.imageW ?? null,
      };
    });
  return {
    ...toVersionDTO(row),
    pages: pages.map(({ id: pageOf, name }) => ({ id: pageOf, name })),
    page: {
      id: page.id,
      name: page.name,
      nodes: snapshot.nodes
        .filter((node) => node.pageId === page.id)
        .map(({ pageId: _page, held, ...node }) => ({ ...node, ...held, revision: 1 })),
      screens,
    },
  };
}

/** HIS-03: the board's state now, kept under a name, for as long as the board. */
export async function nameVersion(
  caller: Caller,
  boardId: string,
  name: string,
): Promise<VersionDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  const id = await withTransaction(async (tx) => {
    // Deleted meanwhile: there is no board to keep a state of.
    if (!(await lockBoard(grant, boardId, tx))) throw boardGone();
    const made = await makeVersion(
      grant,
      boardId,
      { kind: "named", name, madeByUserId: caller.user.id },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: "version.named",
        actor: caller.actor,
        targetType: "version",
        targetId: made,
        boards: [board],
        metadata: { name, board: board.name },
      },
      tx,
    );
    return made;
  });
  const row = await findVersion(grant, id);
  if (!row) throw versionGone();
  return toVersionDTO(row);
}

/**
 * HIS-08: the board, a section or a screen marked delivered as its reader saw it, or refused. What was
 * delivered before is carried on, so its version is let go; under the board's lock, two deliveries
 * lose nothing.
 */
export async function deliverBoard(
  caller: Caller,
  boardId: string,
  { section, screen, state }: DeliverInput,
): Promise<VersionDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "comment");
  const held = section ? await screensOfSection(grant, section) : null;
  const sheet = await sheetOf(grant, board.projectId);
  const id = await withTransaction(async (tx) => {
    if (!(await lockBoard(grant, boardId, tx))) throw boardGone();
    const all = await screensOfBoard(grant, boardId, tx);
    const one = all.find((row) => row.id === screen);
    if (screen && !one) throw notFound("No such screen", "SCREEN_NOT_FOUND");
    const inside = new Set(held?.screens.map((row) => row.id));
    const delivered = one ? [one] : section ? all.filter((row) => inside.has(row.id)) : all;
    // A section of another board holds none of this one's.
    if (section && delivered.length === 0) throw notFound("No such section", "SECTION_NOT_FOUND");
    const parts = await partsOfBoard(grant, boardId, undefined, tx);
    const shown = shownBy(parts);
    const now = stateOf(
      (one ? [one] : all).map((row) => ({ ...row, parts: shown(row.parts) })),
      new Map(parts.map((part) => [part.path, part.fileSha256])),
      sheet?.sha256 ?? null,
    );
    if (now !== state)
      throw new AppError("Written since it was looked at: read it again", "REVISION_CHANGED");
    const before = await findBaseline(grant, boardId, tx);
    await letDeliveriesGo(grant, boardId, inAutomaticDays(), tx);
    const name = one?.title ?? held?.section.name;
    const ids = new Set(delivered.map((row) => row.id));
    const showing = new Set(delivered.flatMap((row) => shown(row.parts)));
    // One a restore brought back is not read yet: it may show any other, so all are kept.
    const unread = parts.some((part) => showing.has(part.path) && knownLoads(part) === null);
    const made = await makeVersion(
      grant,
      boardId,
      {
        kind: "delivered",
        ...(name === undefined ? {} : { name }),
        madeByUserId: caller.user.id,
        baseline: (snapshot) =>
          carriedOn(before, {
            at: new Date().toISOString(),
            by: caller.user.name || caller.user.email,
            sheet,
            parts: (snapshot.parts ?? []).filter((part) => unread || showing.has(part.path)),
            screens: snapshot.screens
              .filter((row) => ids.has(row.id))
              .map((row) => ({
                id: row.id,
                title: row.title,
                path: row.path,
                fileKey: row.fileKey,
                sha256: row.sha256,
                parts: row.parts,
              })),
          }),
      },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: "version.delivered",
        actor: caller.actor,
        targetType: "version",
        targetId: made,
        boards: [board],
        metadata: { board: board.name, screens: ids.size },
      },
      tx,
    );
    return made;
  });
  const row = await findVersion(grant, id);
  if (!row) throw versionGone();
  return toVersionDTO(row);
}

/**
 * What the board's screens were when each was last delivered, less what was deleted for good since;
 * `null` before the first. For who may look at the board: the caller judged it.
 */
export async function baselineOf(grant: Grant, boardId: string): Promise<Baseline | null> {
  const [baseline, erased] = await Promise.all([
    findBaseline(grant, boardId),
    erasedOf(grant, boardId),
  ]);
  return (
    baseline && {
      ...baseline,
      deliveries: baseline.deliveries.map((one) => ({
        ...one,
        screens: one.screens.filter((screen) => !erased.has(screen.id)),
      })),
    }
  );
}

/**
 * HIS-04: the board's state now is first kept as a version, then the whole board returns to the one
 * chosen. A screen and a page the restore removes go to the archives; what it brings back leaves
 * them; what was deleted for good since stays out. One transaction, the board held first, then its
 * pages, then its screens: a batch or a pass writing meanwhile waits, and lands on the restored state.
 * An agent may what its link may do one by one: the route asks `arrange`, the rest is asked here,
 * once the board is held and what the restore would change is known.
 */
export async function restoreVersion(caller: Caller, id: string): Promise<RestoredDTO> {
  const { grant } = caller;
  const row = await findVersion(grant, id);
  if (!row) throw versionGone();
  await requireBoard(caller, row.boardId, "edit", versionGone);
  const kept = await withTransaction(async (tx) => {
    // Held as a write holds it: a pass under way that the restore ends is kept first, as its own.
    const board = await holdBoard(caller, row.boardId, tx);
    if (!board) throw versionGone();
    const snapshot = without(row.snapshot, await erasedOf(grant, row.boardId, tx));
    if (caller.agent)
      for (const needed of neededToReturn(await capture(grant, board.id, tx), snapshot))
        requireCapability(caller.agent, needed);
    const before = await makeVersion(
      grant,
      board.id,
      { kind: "restore", madeByUserId: caller.user.id },
      tx,
    );
    const { pages, nodes } = snapshot;
    const stamps = await restoreArrangement(grant, caller.user.id, board, pages, nodes, tx);
    const holders = [...pages, ...nodes].map((holder) => holder.id);
    await restoreBoardScreens(
      grant,
      caller.user.id,
      board,
      snapshot.screens,
      { holders, stamps },
      tx,
    );
    await restoreBoardParts(grant, board.id, snapshot.parts ?? [], tx);
    // The images its objects name are the board's again, and those it lacks wait for the sweep.
    await pageContentHook.get().settleImages(grant, board.id, tx);
    await recordAudit(
      {
        grant,
        action: "version.restored",
        actor: caller.actor,
        targetType: "version",
        targetId: id,
        boards: [board],
        metadata: { board: board.name, kept: before },
      },
      tx,
    );
    return before;
  });
  const made = await findVersion(grant, kept);
  if (!made) throw versionGone();
  return { kept: toVersionDTO(made) };
}

/**
 * `archives`' subscriber: what a person deletes for good on a board (`erase`) is recorded, and every
 * version of that board leaves it out from then on, read or restored.
 */
export const VERSIONS_ARCHIVE_SUBSCRIBER: ArchiveSubscriber = {
  kinds: ["page", "zone", "section", "screen"],
  async purged(grant, entry, how, tx) {
    const boardId = entry.within.boardId;
    if (how !== "erase" || typeof boardId !== "string") return;
    await insertErasure(grant, boardId, entry.subjectId, tx);
  },
};
