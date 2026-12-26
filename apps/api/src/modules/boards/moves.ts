import type { SentThingsDTO } from "@app/types/modules/boards/dto";
import type { SendThings } from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { AppError, notFound } from "../../common/errors";
import { withTransaction } from "../../db/tenant";
import { sendEntriesToPage } from "../archives";
import { recordAudits } from "../audit";
import type { Caller } from "../auth";
import { Arrangement, drawingsInside } from "./changes";
import { changedSince, holdBoard, pageContentHook, type SentScreens } from "./content";
import {
  bumpPage,
  type Landing,
  livePagesOf,
  lockPage,
  type NodeRow,
  nodesOf,
  sendNodes,
  sendPublications,
  touchBoard,
} from "./queries";
import { pageGone, requirePage } from "./service";

type Content = ReturnType<typeof pageContentHook.get>;
type ScreenPlace = Awaited<ReturnType<Content["placeStamps"]>>[number];

/** What goes, worked out whole before anything is written: all of it goes, or none does. */
interface Sending {
  /** Nodes that land alike, one statement each: a section of hundreds of things is a few. */
  nodes: { ids: string[]; landing: Landing }[];
  screens: SentScreens[];
  /** Every zone and section that goes, those waiting in the archives with the rest. */
  containers: string[];
  /** The zones, sections and objects that go, their number added to the landing page's. */
  size: number;
  shown: { sections: number; drawings: number; screens: ScreenPlace[] };
}

const gone = (ids: readonly string[]) =>
  notFound(`Not on this page: ${ids.join(", ")}`, "NODE_NOT_FOUND");

/** Puts what lands alike together, under one key. */
class Groups<Shared> {
  private readonly groups = new Map<string, { ids: string[]; shared: Shared }>();

  add(ids: readonly string[], shared: Shared): void {
    if (ids.length === 0) return;
    const key = JSON.stringify(shared);
    const group = this.groups.get(key);
    if (group) group.ids.push(...ids);
    else this.groups.set(key, { ids: [...ids], shared });
  }

  all() {
    return [...this.groups.values()];
  }
}

function plan(
  { things, drawings, base, starts }: SendThings,
  rows: readonly NodeRow[],
  shown: ReadonlyMap<string, ScreenPlace>,
  there: Arrangement,
): Sending {
  const here = new Arrangement(rows);
  const named = new Map(things.map((thing) => [thing.id, thing]));
  /** The zone or section named that holds it, at any depth: it goes with that one. */
  const carried = (parentId: string | null) => {
    for (let at = parentId; at; at = here.get(at)?.parentId ?? null) if (named.has(at)) return true;
    return false;
  };
  const missing = [...named.keys()].filter((id) => !here.live(id) && !shown.has(id));
  if (missing.length > 0) throw gone(missing);

  const nodes = new Groups<Landing>();
  const screens = new Groups<{ parentId: string | null; dx: number; dy: number }>();
  const holders = new Groups<{ dx: number; dy: number }>();
  const containers = new Map<string, { dx: number; dy: number }>();
  const sent = new Set<string>();
  const drawn = new Set<string>();
  let sections = 0;

  for (const { id, parentId, x, y } of named.values()) {
    const node = here.get(id);
    const at = (node ?? shown.get(id)) as NodeRow | ScreenPlace;
    if (carried("parentNodeId" in at ? at.parentNodeId : at.parentId)) continue;
    if (changedSince(at.placeChangedIn, base)) {
      throw new AppError("Another person placed one of them since", "THINGS_CHANGED");
    }
    const parent = parentId === null ? null : there.live(parentId);
    if (parent === undefined) {
      throw new AppError(
        "No such zone or section on the page they go to",
        "NODE_PARENT_ON_OTHER_PAGE",
      );
    }
    if (parent?.kind === "object") {
      throw new AppError("An object holds nothing", "NODE_PARENT_INVALID");
    }
    const by = { dx: (x ?? at.x) - at.x, dy: (y ?? at.y) - at.y };
    if (!node) {
      screens.add([id], { parentId, ...by });
      continue;
    }
    if (node.kind === "object") {
      nodes.add([id], { ...by, depth: 0, under: { parentId } });
      sent.add(id);
      drawn.add(id);
      continue;
    }
    const subtree = here.subtree(id);
    const held = subtree.filter((row) => row.kind !== "object");
    // From one page to another, neither held there nor here: it stays what it is.
    const stays = parent === null && node.parentId === null;
    const depth = stays ? 0 : (parent ? parent.depth + 1 : 0) - node.depth;
    if (Math.max(...held.map((row) => row.depth)) + depth > BOARD_LIMITS.maxDepth) {
      throw new AppError("They would sit deeper than a page allows", "SECTION_TOO_DEEP");
    }
    const kind = parent ? "section" : "zone";
    nodes.add([id], { ...by, depth, under: { parentId, ...(stays ? {} : { kind }) } });
    nodes.add(
      subtree.flatMap((row) => (row.id === id ? [] : row.id)),
      { ...by, depth },
    );
    holders.add(
      held.map((row) => row.id),
      by,
    );
    for (const row of subtree) {
      sent.add(row.id);
      if (row.kind !== "object") containers.set(row.id, by);
      if (!here.live(row.id)) continue;
      if (row.kind === "object") drawn.add(row.id);
      else sections++;
    }
  }

  if (drawings) {
    // What lies in a section that goes is seen as its own, though nothing holds it.
    const live = new Set([...containers.keys()].filter((id) => here.live(id)));
    for (const [id, inside] of drawingsInside(rows, live, new Set(named.keys()))) {
      const loose = inside.filter((one) => !sent.has(one));
      nodes.add(loose, { ...(containers.get(id) as { dx: number; dy: number }), depth: 0 });
      for (const one of loose) {
        sent.add(one);
        drawn.add(one);
      }
    }
  }

  const going = new Set([...screens.all().flatMap(({ ids }) => ids)]);
  const goes = [...shown.values()].filter(
    (screen) => going.has(screen.id) || containers.has(screen.parentNodeId ?? ""),
  );
  if (starts && !goes.some((screen) => screen.id === starts)) throw gone([starts]);
  if (there.size + sent.size > BOARD_LIMITS.nodesPerPage) {
    throw new AppError(
      `A page holds at most ${BOARD_LIMITS.nodesPerPage} sections and drawings`,
      "PAGE_FULL",
    );
  }
  return {
    nodes: nodes.all().map(({ ids, shared }) => ({ ids, landing: shared })),
    screens: [
      ...screens
        .all()
        .map(({ ids, shared: { parentId, ...by } }) => ({ which: { ids, parentId }, ...by })),
      ...holders.all().map(({ ids, shared }) => ({ which: { holders: ids }, ...shared })),
    ],
    containers: [...containers.keys()],
    size: sent.size,
    shown: { sections, drawings: drawn.size, screens: goes },
  };
}

/**
 * BRD-72: things of a page sent to another page of its board, in one transaction, with all they hold
 * at any depth, what waits in the archives included: their ids stay, so their history, their comments
 * and their links do. One held by another of them goes with it. Refused whole when one of them is on
 * the page no more, was placed by another since `base`, or cannot land where it is asked to.
 */
export async function sendThings(
  caller: Caller,
  pageId: string,
  input: SendThings,
): Promise<SentThingsDTO> {
  const { grant } = caller;
  const { toPageId } = input;
  const { board } = await requirePage(caller, pageId, "edit");
  return withTransaction(async (tx) => {
    if (!(await holdBoard(caller, board.id, tx))) throw pageGone();
    const pages = new Set((await livePagesOf(grant, [board.id], tx)).map((page) => page.id));
    if (pageId === toPageId || !pages.has(pageId) || !pages.has(toPageId)) throw pageGone();
    // In the order of their ids, as a screen changing page takes them.
    for (const id of [pageId, toPageId].sort()) await lockPage(grant, id, tx);

    const content = pageContentHook.get();
    const rows = await nodesOf(grant, [pageId], tx);
    const there = new Arrangement(await nodesOf(grant, [toPageId], tx));
    const stamps = await content.placeStamps(grant, pageId, tx);
    const sending = plan(input, rows, new Map(stamps.map((row) => [row.id, row])), there);
    const started = sending.shown.screens.find((screen) => screen.starts)?.id ?? null;
    const starts =
      input.starts && !(await content.placeStamps(grant, toPageId, tx)).some((row) => row.starts)
        ? input.starts
        : null;

    const revision = await bumpPage(grant, pageId, tx);
    const landedRevision = await bumpPage(grant, toPageId, tx);
    // The archives' entries first: the purge takes an entry, then what it names.
    const containers = new Set(sending.containers);
    const waiting = [
      ...rows.flatMap((row) => (row.archivedAt && containers.has(row.id) ? row.id : [])),
      ...(await content.archivedIn(grant, sending.containers, tx)),
    ];
    await sendEntriesToPage(grant, waiting, toPageId, tx);
    for (const { ids, landing } of sending.nodes) {
      await sendNodes(grant, ids, toPageId, landing, landedRevision, tx);
    }
    await sendPublications(grant, sending.containers, toPageId, tx);
    await content.sendScreens(
      grant,
      board.id,
      { from: pageId, to: toPageId },
      sending.screens,
      { revision: landedRevision, starts },
      tx,
    );

    await touchBoard(grant, board.id, !caller.agent, tx);
    // Both pages changed: who has either open is told.
    await recordAudits(
      [pageId, toPageId].map((targetId) => ({
        grant,
        action: "page.changed" as const,
        actor: caller.actor,
        targetType: "page" as const,
        targetId,
        boards: [board],
        metadata: { applied: input.things.length, skipped: 0 },
      })),
      tx,
    );
    const { sections, drawings, screens } = sending.shown;
    return { revision, landedRevision, sections, drawings, screens: screens.length, started };
  });
}
