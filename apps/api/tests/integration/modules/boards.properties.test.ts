import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { type ApiResponse, ON_DEMAND_JOBS } from "@app/types";
import type { PageChangesResultDTO, PageDTO } from "@app/types/modules/boards/dto";
import type { Facet } from "@app/types/modules/boards/enums";
import { FACETS, type NodeChange, type ScreenChange } from "@app/types/modules/boards/inputs";
import { SCREENS_JOBS } from "@app/types/modules/screens/jobs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { startJobSender, stopJobSender } from "../../../src/db/jobs";
import { boardNodes, boardPages, screens, throttle } from "../../../src/db/schema";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import { clearTestUser, useRealAuth } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { addTestMember, insertTestAgentLink, insertTestUser } from "../../helpers/factories";
import { RealAuthClient, signUpWithOrganization } from "../../helpers/real-auth";
import { PUT, withAgent } from "../../helpers/request";
import { screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/**
 * BRD-29 to BRD-34, searched at random: a stale batch never changes what
 * it has not seen, and never sends to the archives what it has not seen, unless that change is in
 * its answer's set-asides. Two or three people edit one small page, each through a mirror of the
 * web's `ApiPageStore` (its bases, its answers, its reads) and of `usePageChanges` (a batch kept
 * through a cut, the gestures queued behind it); after each batch that lands, the page's rows are
 * compared with what each other person wrote since the sender's base.
 *
 * Run on a `bun test` of this file, since the suite's runner passes no other variable:
 * `BOARDS_PROPS_SEED` replays a seed (the first slice runs it); `BOARDS_PROPS_SLICES` sets the slices
 * for a long run, each of `BOARDS_PROPS_RUNS` sequences (25, about 3 s on a quiet machine, held by
 * `SLICE_MS`); `BOARDS_PROPS_SHRINK=1` lets fast-check shrink a failure to its shortest sequence, which
 * can pass it; `BOARDS_PROPS_FIND=<kind>` fails on a set-aside of that kind (`FOR_NOTHING`), to shrink
 * one.
 */
const app = createTestApp();
startScreensStore();

type Answer<T> = ApiResponse<T> & { code?: string };
type Wire = NodeChange | ScreenChange;
type Base = number | { place: number; look: number };

beforeAll(async () => {
  await migrateJobs(jobsConnection(), ON_DEMAND_JOBS);
  await migrateJobs(jobsConnection(), SCREENS_JOBS);
  await startJobSender();
});
afterAll(stopJobSender);

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
});

// ---------------------------------------------------------------------------------------------
// The steps: what a person does, by the names of the page's things.
// ---------------------------------------------------------------------------------------------

/** The page's things: a zone, two sections one in the other, four screens, two notes. */
const TREE = ["Z", "S1", "S2", "E1", "E2", "E3", "E4", "N1", "N2"] as const;
/** What a person may create during a sequence. */
const MADE = ["C1", "C2", "C3"] as const;
type Name = (typeof TREE)[number] | (typeof MADE)[number];

type Step =
  | { who: number; do: "create"; kind: "section" | "note"; in: Name; as: Name }
  | { who: number; do: "move"; target: Name; dx: number; dy: number }
  | { who: number; do: "resize"; target: Name; d: number }
  | { who: number; do: "rename"; target: Name; to: string }
  | { who: number; do: "reparent"; target: Name; into: Name | null }
  | { who: number; do: "remove"; target: Name; release: boolean }
  | { who: number; do: "restore"; target: Name }
  /** The editor's pause: what waits leaves; offline, the first batch is kept, the rest queued. */
  | { who: number; do: "send" }
  | { who: number; do: "offline" }
  /** Back: the kept batch is sent again as it was, then what was queued, then the read. */
  | { who: number; do: "online" }
  /** The room's `page.changed`: the page read, drawn only once nothing of mine waits. */
  | { who: number; do: "read" };

const show = (step: Step) => {
  const { who, ...rest } = step;
  return `${PEOPLE[who] ?? who} ${JSON.stringify(rest)}`;
};

const PEOPLE = ["Nathaniel", "Julian", "Jérôme"] as const;

// ---------------------------------------------------------------------------------------------
// A person's tab: the page drawn, and a mirror of `ApiPageStore` and `usePageChanges`.
// ---------------------------------------------------------------------------------------------

interface LocalNode {
  id: string;
  kind: "zone" | "section" | "object";
  parentId: string | null;
  depth: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string | null;
}
interface LocalScreen {
  id: string;
  parentId: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Drawn {
  nodes: Map<string, LocalNode>;
  screens: Map<string, LocalScreen>;
}

function drawnOf(page: PageDTO): Drawn {
  return {
    nodes: new Map(
      page.nodes.map((node) => [
        node.id,
        {
          id: node.id,
          kind: node.kind,
          parentId: node.parentId,
          depth: node.depth,
          name: node.name,
          x: node.x,
          y: node.y,
          w: node.w,
          h: node.h,
          text: node.object?.kind === "note" ? node.object.text : null,
        },
      ]),
    ),
    screens: new Map(
      page.screens.map((screen) => [
        screen.id,
        {
          id: screen.id,
          parentId: screen.parentId,
          x: screen.x,
          y: screen.y,
          w: screen.w,
          h: screen.h,
        },
      ]),
    ),
  };
}

const isContainer = (node: LocalNode | undefined) =>
  node !== undefined && (node.kind === "zone" || node.kind === "section");

/** The nodes a container holds, at any depth, itself first (the engine's `subtree`). */
function subtreeOf(drawn: Drawn, id: string): LocalNode[] {
  const found: LocalNode[] = [];
  const queue = [id];
  while (queue.length > 0) {
    const at = queue.shift() as string;
    const node = drawn.nodes.get(at);
    if (!node) continue;
    found.push(node);
    for (const child of drawn.nodes.values()) if (child.parentId === at) queue.push(child.id);
  }
  return found;
}

/** `nodesInside` of `api-page-store.ts`: what a container holds, at any depth, without itself. */
function nodesInside(drawn: Drawn, id: string): string[] {
  return subtreeOf(drawn, id)
    .map((node) => node.id)
    .filter((one) => one !== id);
}

/** A batch as it left `pending`: its bases stamped, and what the tab knew of every thing then. */
interface Sent {
  changes: Wire[];
  key: string;
  /** The revision through which the tab knew a facet of a thing as the batch left. */
  known: (id: string, facet: Facet) => number;
  /** The tab's last answer as the batch left: what its own earlier batches wrote, answered. */
  lastAnswer: number;
}

/** The base a change sent for `facet`, if it judges it. */
function sentBase(change: Wire, facet: Facet): number | undefined {
  if (change.op === "create" || change.op === "restore") return undefined;
  const base = change.base as Base | undefined;
  if (base === undefined) return undefined;
  if (typeof base === "number") return FACETS[change.op].includes(facet) ? base : undefined;
  return base[facet];
}

class Tab {
  drawn: Drawn;
  online = true;
  kept: Sent | null = null;
  pending: Wire[] = [];
  /** An answer skipped something, or a batch was refused: the editor reads again once settled. */
  reread: "receive" | "replace" | null = null;
  /** Each zone or section this person deleted, as it held things then: what an undo brings back. */
  readonly archived = new Map<string, Drawn>();

  // `ApiPageStore`'s bookkeeping, mirrored field for field.
  serverRevision: number;
  readonly seen = new Map<string, Partial<Record<Facet, number>>>();
  lastAnswer = 0;
  readonly released = new Map<string, string[]>();
  readonly deleted = new Set<string>();

  readonly who: number;
  readonly client: RealAuthClient;

  constructor(who: number, client: RealAuthClient, page: PageDTO) {
    this.who = who;
    this.client = client;
    this.drawn = drawnOf(page);
    this.serverRevision = page.revision;
  }

  known(id: string, facet: Facet): number {
    return this.seen.get(id)?.[facet] ?? this.serverRevision;
  }

  /** `#removeBase`: a zone's or a section's delete knows it through the last read drawn. */
  removeBase(id: string): { place: number; look: number } {
    if (this.deleted.has(id) || isContainer(this.drawn.nodes.get(id))) {
      return { place: this.serverRevision, look: this.serverRevision };
    }
    return { place: this.known(id, "place"), look: this.known(id, "look") };
  }

  /** `withBase`: each change given its base by its op as its batch leaves. */
  withBase(change: Wire): Wire {
    if (change.op === "create" || change.op === "restore") return change;
    if (change.op === "remove") return { ...change, base: this.removeBase(change.id) };
    return { ...change, base: this.known(change.id, FACETS[change.op][0] ?? "place") };
  }

  /** `usePageChanges`' `send`: what waits leaves as one batch, its bases stamped now. */
  leave(): Sent {
    const seen = new Map([...this.seen].map(([id, sides]) => [id, { ...sides }]));
    const server = this.serverRevision;
    const changes = this.pending.splice(0).map((change) => this.withBase(change));
    return {
      changes,
      key: crypto.randomUUID(),
      lastAnswer: this.lastAnswer,
      known: (id, facet) => {
        let known = seen.get(id)?.[facet] ?? server;
        for (const change of changes) {
          const base = change.id === id ? sentBase(change, facet) : undefined;
          if (base !== undefined) known = Math.min(known, base);
        }
        return known;
      },
    };
  }

  /** `usePageChanges`' `push`: an undo of a removal still waiting cancels it instead of leaving. */
  push(changes: readonly Wire[]): void {
    for (const change of changes) {
      const removal =
        change.op === "restore"
          ? this.pending.findIndex((one) => one.op === "remove" && one.id === change.id)
          : -1;
      if (removal >= 0) this.pending.splice(removal, 1);
      else this.pending.push(change);
    }
  }

  /** `answered`, mirrored line for line. */
  answered(batch: readonly Wire[], answer: PageChangesResultDTO): void {
    const setAside = new Set(
      answer.skipped.filter((one) => one.reason === "changed").map((one) => one.id),
    );
    const skipped = new Set(answer.skipped.map((one) => one.id));
    for (const change of batch) {
      if (setAside.has(change.id)) continue;
      if ((change.op === "create" || change.op === "restore") && skipped.has(change.id)) continue;
      if (change.op === "remove" && change.release && !skipped.has(change.id)) {
        for (const id of this.released.get(change.id) ?? []) this.see(id, ["place"], answer);
      }
      const sides: readonly Facet[] =
        change.op === "create" || change.op === "restore" ? ["place", "look"] : FACETS[change.op];
      this.see(change.id, sides, answer);
    }
    for (const change of batch) {
      if (change.op !== "remove") continue;
      this.released.delete(change.id);
      this.deleted.delete(change.id);
    }
    this.lastAnswer = Math.max(this.lastAnswer, answer.revision);
  }

  private see(id: string, sides: readonly Facet[], answer: PageChangesResultDTO): void {
    const seen = { ...this.seen.get(id) };
    for (const side of sides) seen[side] = Math.max(seen[side] ?? 0, answer.revision);
    this.seen.set(id, seen);
  }

  /** `receive`: a read drawn when strictly newer than the last, never below my last answer. */
  receive(page: PageDTO): void {
    if (page.revision < this.serverRevision) return;
    if (page.revision < this.lastAnswer) return;
    // At the same revision, `#refreshContent` takes a screen's content alone, never a place.
    if (page.revision > this.serverRevision) this.replace(page);
  }

  replace(page: PageDTO): void {
    if (page.revision < this.serverRevision) return;
    if (page.revision < this.lastAnswer) return;
    this.serverRevision = Math.max(this.serverRevision, page.revision);
    this.seen.clear();
    this.drawn = drawnOf(page);
  }

  get settled(): boolean {
    return this.kept === null && this.pending.length === 0;
  }
}

// ---------------------------------------------------------------------------------------------
// A gesture on the page drawn: the engine's changes applied there, then `toWire`'s order.
// ---------------------------------------------------------------------------------------------

const centreIn = (node: LocalNode, box: LocalNode) => {
  const x = node.x + node.w / 2;
  const y = node.y + node.h / 2;
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
};

/**
 * One gesture of `step` on `tab`'s page drawn, or nothing when the engine would refuse it there:
 * its wire changes in `toWire`'s order, the page drawn changed as the engine changes it, and
 * `ApiPageStore.apply`'s bookkeeping of releases and deletions.
 */
function gesture(tab: Tab, step: Step, ids: Map<Name, string>): Wire[] {
  const { drawn } = tab;
  const idOf = (name: Name | null) => (name === null ? null : (ids.get(name) ?? null));
  switch (step.do) {
    case "create": {
      if (ids.has(step.as)) return [];
      const id = crypto.randomUUID();
      if (step.kind === "note") {
        const at = { x: 6000 + MADE.indexOf(step.as as (typeof MADE)[number]) * 200, y: 0 };
        ids.set(step.as, id);
        drawn.nodes.set(id, {
          id,
          kind: "object",
          parentId: null,
          depth: 0,
          name: "",
          ...at,
          w: 100,
          h: 100,
          text: step.as,
        });
        return [
          {
            op: "create",
            id,
            kind: "object",
            object: { kind: "note", text: step.as },
            ...at,
            w: 100,
            h: 100,
          },
        ];
      }
      const parent = drawn.nodes.get(idOf(step.in) ?? "");
      if (!parent || !isContainer(parent) || parent.depth >= 4) return [];
      ids.set(step.as, id);
      const node: LocalNode = {
        id,
        kind: "section",
        parentId: parent.id,
        depth: parent.depth + 1,
        name: step.as,
        x: parent.x + 20,
        y: parent.y + 20,
        w: 120,
        h: 120,
        text: null,
      };
      drawn.nodes.set(id, node);
      return [
        {
          op: "create",
          id,
          kind: "section",
          parentId: parent.id,
          name: node.name,
          x: node.x,
          y: node.y,
          w: node.w,
          h: node.h,
        },
      ];
    }
    case "move": {
      const id = idOf(step.target) ?? "";
      const dx = step.dx === 0 && step.dy === 0 ? 10 : step.dx;
      const { dy } = step;
      const screen = drawn.screens.get(id);
      if (screen) {
        screen.x += dx;
        screen.y += dy;
        return [{ op: "moveScreen", id, x: screen.x, y: screen.y }];
      }
      const node = drawn.nodes.get(id);
      if (!node) return [];
      if (!isContainer(node)) {
        node.x += dx;
        node.y += dy;
        return [{ op: "move", id, x: node.x, y: node.y }];
      }
      // The container, what it holds, the objects whose centre it holds, its screens.
      const held = subtreeOf(drawn, id);
      const moved = new Map(held.map((one) => [one.id, one]));
      for (const other of drawn.nodes.values()) {
        if (isContainer(other) || moved.has(other.id)) continue;
        if (centreIn(other, node)) moved.set(other.id, other);
      }
      const holders = new Set(held.map((one) => one.id));
      const carried = [...drawn.screens.values()].filter(
        (one) => one.parentId !== null && holders.has(one.parentId),
      );
      const nodes = [...moved.values()].sort((a, b) => a.depth - b.depth);
      for (const one of nodes) {
        one.x += dx;
        one.y += dy;
      }
      for (const one of carried) {
        one.x += dx;
        one.y += dy;
      }
      return [
        ...nodes.map((one): Wire => ({ op: "move", id: one.id, x: one.x, y: one.y })),
        ...carried.map((one): Wire => ({ op: "moveScreen", id: one.id, x: one.x, y: one.y })),
      ];
    }
    case "resize": {
      const id = idOf(step.target) ?? "";
      const screen = drawn.screens.get(id);
      if (screen) {
        const w = Math.min(
          SCREEN_LIMITS.maxSize,
          Math.max(SCREEN_LIMITS.minSize, screen.w + step.d),
        );
        if (w === screen.w) return [];
        screen.w = w;
        const h = Math.min(SCREEN_LIMITS.maxSize, Math.max(SCREEN_LIMITS.minSize, screen.h));
        return [{ op: "resizeScreen", id, x: screen.x, y: screen.y, w, h }];
      }
      const node = drawn.nodes.get(id);
      if (!node || step.d === 0) return [];
      node.w = Math.max(20, node.w + step.d);
      node.h = Math.max(20, node.h + step.d);
      return [{ op: "resize", id, x: node.x, y: node.y, w: node.w, h: node.h }];
    }
    case "rename": {
      const id = idOf(step.target) ?? "";
      const node = drawn.nodes.get(id);
      if (!node) return [];
      if (node.kind === "object") {
        node.text = step.to;
        return [{ op: "redraw", id, object: { kind: "note", text: step.to } }];
      }
      node.name = step.to;
      return [{ op: "rename", id, name: step.to }];
    }
    case "reparent": {
      const id = idOf(step.target) ?? "";
      const into = step.into === null ? null : drawn.nodes.get(idOf(step.into) ?? "");
      if (step.into !== null && (!into || !isContainer(into))) return [];
      const screen = drawn.screens.get(id);
      if (screen) {
        const parentId = into?.id ?? null;
        if (parentId === screen.parentId) return [];
        screen.parentId = parentId;
        return [{ op: "reparentScreen", id, parentId, x: screen.x, y: screen.y }];
      }
      const node = drawn.nodes.get(id);
      if (node?.kind !== "section" || !into || into.id === node.parentId) return [];
      const held = subtreeOf(drawn, id);
      if (held.some((one) => one.id === into.id)) return [];
      const shift = into.depth + 1 - node.depth;
      if (Math.max(...held.map((one) => one.depth)) + shift > 4) return [];
      node.parentId = into.id;
      for (const one of held) one.depth += shift;
      return [{ op: "reparent", id, parentId: into.id, x: node.x, y: node.y }];
    }
    case "remove": {
      const id = idOf(step.target) ?? "";
      const node = drawn.nodes.get(id);
      if (!node) return [];
      if (node.kind === "object") {
        drawn.nodes.delete(id);
        return [{ op: "remove", id }];
      }
      if (step.release) {
        const sections = [...drawn.nodes.values()].filter((one) => one.parentId === id);
        // Left out of this model: a zone handing its sections to the page (`boards.test.ts` holds it).
        if (node.kind === "zone" && sections.length > 0) return [];
        const direct = [...drawn.screens.values()].filter((one) => one.parentId === id);
        tab.released.set(id, [...nodesInside(drawn, id), ...direct.map((one) => one.id)]);
        tab.deleted.add(id);
        const to = node.kind === "zone" ? null : node.parentId;
        for (const one of direct) one.parentId = to;
        for (const section of sections) {
          section.parentId = to;
          for (const one of subtreeOf(drawn, section.id)) one.depth -= 1;
        }
        drawn.nodes.delete(id);
        tab.archived.set(id, { nodes: new Map([[id, node]]), screens: new Map() });
        return [{ op: "remove", id, release: true }];
      }
      tab.deleted.add(id);
      const held = subtreeOf(drawn, id);
      const holders = new Set(held.map((one) => one.id));
      const carried = [...drawn.screens.values()].filter(
        (one) => one.parentId !== null && holders.has(one.parentId),
      );
      tab.archived.set(id, {
        nodes: new Map(held.map((one) => [one.id, one])),
        screens: new Map(carried.map((one) => [one.id, one])),
      });
      for (const one of held) drawn.nodes.delete(one.id);
      for (const one of carried) drawn.screens.delete(one.id);
      return [{ op: "remove", id }];
    }
    case "restore": {
      const id = idOf(step.target) ?? "";
      const was = tab.archived.get(id);
      if (!was || drawn.nodes.has(id)) return [];
      tab.archived.delete(id);
      for (const [at, one] of was.nodes) if (!drawn.nodes.has(at)) drawn.nodes.set(at, one);
      for (const [at, one] of was.screens) if (!drawn.screens.has(at)) drawn.screens.set(at, one);
      return [{ op: "restore", id }];
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// The page as the database holds it, and the oracle.
// ---------------------------------------------------------------------------------------------

interface Thing {
  live: boolean;
  /** Its parent, its place relative to it, its size: what a carried move leaves unchanged. */
  place: string;
  /** A node's name and drawing; a screen has none in the batch. */
  look: string | null;
  stamps: Record<Facet, number>;
  kind: "zone" | "section" | "object" | "screen";
  parent: string | null;
}

async function rowsOf(pageId: string): Promise<{ things: Map<string, Thing>; revision: number }> {
  const nodes = await db.select().from(boardNodes).where(eq(boardNodes.pageId, pageId));
  const placed = await db.select().from(screens).where(eq(screens.pageId, pageId));
  const [page] = await db
    .select({ revision: boardPages.revision })
    .from(boardPages)
    .where(eq(boardPages.id, pageId));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const live = (id: string | null): boolean => {
    for (
      let at = id ? byId.get(id) : undefined;
      at;
      at = at.parentId ? byId.get(at.parentId) : undefined
    ) {
      if (at.archivedAt) return false;
    }
    return id === null || byId.has(id);
  };
  const relative = (parentId: string | null, x: number, y: number) => {
    const parent = parentId ? byId.get(parentId) : undefined;
    return parent ? [x - parent.x, y - parent.y] : [x, y];
  };
  const things = new Map<string, Thing>();
  for (const node of nodes) {
    things.set(node.id, {
      kind: node.kind,
      parent: node.parentId,
      live: live(node.id),
      place: JSON.stringify([
        node.parentId,
        ...relative(node.parentId, node.x, node.y),
        node.w,
        node.h,
      ]),
      look: JSON.stringify([node.name, node.object]),
      stamps: { place: node.placeChangedIn, look: node.lookChangedIn },
    });
  }
  for (const screen of placed) {
    things.set(screen.id, {
      kind: "screen",
      parent: screen.parentNodeId,
      live: !screen.archivedAt && live(screen.parentNodeId),
      place: JSON.stringify([
        screen.parentNodeId,
        ...relative(screen.parentNodeId, screen.x, screen.y),
        screen.w,
      ]),
      look: null,
      stamps: { place: screen.placeChangedIn, look: 0 },
    });
  }
  return { things, revision: page?.revision ?? 0 };
}

const FACET_LIST: readonly Facet[] = ["place", "look"];

interface Report {
  violations: string[];
  batches: number;
  changes: number;
  setAside: number;
  /** `changed` skips with no other person's write since the base, each by its kind. */
  forNothing: { kind: ForNothing; detail: string }[];
  refused: string[];
}

interface Sequence {
  pageId: string;
  ids: Map<Name, string>;
  tabs: Tab[];
  /** Who last wrote each facet of each thing, and in which batch's revision. */
  wrote: Map<string, Partial<Record<Facet, { by: number; revision: number }>>>;
  report: Report;
  steps: readonly Step[];
  at: number;
}

const nameOf = (seq: Sequence, id: string) =>
  [...seq.ids].find(([, one]) => one === id)?.[0] ?? id.slice(0, 8);

/**
 * Why a change was set aside when no other person wrote what it judges since its base, the accepted
 * costs and the defects told apart:
 * - `container-remove`: a zone's or a section's delete, judged through the last read drawn;
 * - `carried`: a thing held by a container whose change of this batch was set aside;
 * - `own-answered`: the sender's own write, already answered when the batch left, not in its base;
 * - `own-unanswered`: the sender's own write, not yet answered when the batch left;
 * - `unwritten`: a stamp past the base that no batch's write explains.
 */
const FOR_NOTHING = [
  "container-remove",
  "carried",
  "own-answered",
  "own-unanswered",
  "unwritten",
] as const;
type ForNothing = (typeof FOR_NOTHING)[number];

function forNothing(
  seq: Sequence,
  tab: Tab,
  sent: Sent,
  before: ReadonlyMap<string, Thing>,
  setAside: ReadonlySet<string>,
  id: string,
  facet: Facet,
): ForNothing | null {
  const others = (one: string) =>
    FACET_LIST.some((side) => {
      const write = seq.wrote.get(one)?.[side];
      return write && write.by !== tab.who && write.revision > sent.known(one, side);
    });
  const holds = (holder: string, one: string) => {
    for (let at: string | null = one; at; at = before.get(at)?.parent ?? null) {
      if (at === holder) return true;
    }
    return false;
  };
  // A container is judged on all it holds: another's write anywhere inside explains it.
  const othersIn = (holder: string) =>
    [...before.keys()].some((one) => holds(holder, one) && others(one));
  if (others(id)) return null;
  const thing = before.get(id);
  const removed = sent.changes.some((change) => change.op === "remove" && change.id === id);
  if (removed && (thing?.kind === "zone" || thing?.kind === "section")) {
    if (othersIn(id)) return null;
    // Its base is the last read drawn: my own write inside since then is the accepted cost.
    const base = sentBase(
      sent.changes.find((change) => change.op === "remove" && change.id === id) as Wire,
      "place",
    );
    const mine = [...before.keys()].some((one) => {
      if (!holds(id, one)) return false;
      const written = seq.wrote.get(one);
      return FACET_LIST.some((side) => {
        const write = written?.[side];
        return write && write.by === tab.who && write.revision > (base ?? 0);
      });
    });
    return mine ? "container-remove" : "unwritten";
  }
  // Set aside with a container, itself perhaps carried by one further up: the topmost explains it.
  let carried = false;
  for (let at = thing?.parent ?? null; at; at = before.get(at)?.parent ?? null) {
    if (!setAside.has(at)) continue;
    if (othersIn(at)) return null;
    carried = true;
  }
  if (carried) return "carried";
  const write = seq.wrote.get(id)?.[facet];
  if (write && write.by === tab.who && write.revision > sent.known(id, facet)) {
    return write.revision <= sent.lastAnswer ? "own-answered" : "own-unanswered";
  }
  return "unwritten";
}

/** A batch of `tab` lands: the oracle judges it against the rows before and after. */
async function arrive(seq: Sequence, tab: Tab, sent: Sent): Promise<void> {
  const before = await rowsOf(seq.pageId);
  const answer = await tab.client.call<Answer<PageChangesResultDTO>>(
    `/api/v1/pages/${seq.pageId}/changes`,
    { changes: sent.changes },
    { "idempotency-key": sent.key },
  );
  const after = await rowsOf(seq.pageId);
  const { report } = seq;
  report.batches++;
  report.changes += sent.changes.length;
  const where = `step ${seq.at + 1} (${show(seq.steps[seq.at] as Step)})`;
  if (answer.status !== 200) {
    // A 4xx is final: dropped, and the editor reads the page again (`usePageChanges`).
    report.refused.push(`${where}: ${answer.status} ${answer.json.code ?? ""}`);
    tab.reread = "replace";
    return;
  }
  const result = answer.json.data;
  const setAside = new Set(
    result.skipped.filter((one) => one.reason === "changed").map((one) => one.id),
  );
  report.setAside += setAside.size;
  for (const one of result.skipped) {
    if (one.reason !== "changed") continue;
    const kind = forNothing(seq, tab, sent, before.things, setAside, one.id, one.facet ?? "place");
    if (kind) {
      report.forNothing.push({
        kind,
        detail: `${where}: ${nameOf(seq, one.id)} ${one.facet} set aside, ${kind}`,
      });
    }
  }
  // The invariant: what another wrote since my base is still there, and live, or mine was set aside.
  for (const [id, was] of before.things) {
    if (!was.live) continue;
    const now = after.things.get(id);
    for (const facet of FACET_LIST) {
      if (facet === "look" && was.look === null) continue;
      const write = seq.wrote.get(id)?.[facet];
      if (!write || write.by === tab.who) continue;
      const known = sent.known(id, facet);
      if (write.revision <= known) continue;
      const lost = !now?.live
        ? "archived or removed"
        : now[facet] !== was[facet]
          ? `${facet} ${was[facet]} became ${now[facet]}`
          : null;
      if (lost && !setAside.has(id)) {
        report.violations.push(
          `${where}: ${PEOPLE[tab.who]}'s batch ${JSON.stringify(sent.changes)} answered ` +
            `${JSON.stringify(result)}: ${nameOf(seq, id)}'s ${facet}, written by ` +
            `${PEOPLE[write.by]} in r${write.revision} after the base r${known}, was lost: ${lost}`,
        );
      }
    }
  }
  // Who wrote what: a facet stamped or changed by this batch is its sender's, at its revision.
  const revision = before.revision + 1;
  for (const [id, now] of after.things) {
    const was = before.things.get(id);
    for (const facet of FACET_LIST) {
      if (facet === "look" && now.look === null) continue;
      const written = !was || was.stamps[facet] !== now.stamps[facet] || was[facet] !== now[facet];
      if (!written) continue;
      seq.wrote.set(id, { ...seq.wrote.get(id), [facet]: { by: tab.who, revision } });
    }
  }
  tab.answered(sent.changes, result);
  if (result.skipped.length > 0) tab.reread ??= "receive";
}

async function readAgain(seq: Sequence, tab: Tab): Promise<void> {
  const read = await tab.client.call<Answer<PageDTO>>(`/api/v1/pages/${seq.pageId}`);
  if (tab.reread === "replace") tab.replace(read.json.data);
  else tab.receive(read.json.data);
  tab.reread = null;
}

/** Online: the kept batch sent again as it was, then what waits, its bases stamped as it leaves. */
async function deliver(seq: Sequence, tab: Tab): Promise<void> {
  if (tab.kept) {
    await arrive(seq, tab, tab.kept);
    tab.kept = null;
  }
  if (tab.pending.length > 0) await arrive(seq, tab, tab.leave());
  if (tab.reread && tab.settled) await readAgain(seq, tab);
}

async function play(seq: Sequence, step: Step): Promise<void> {
  const tab = seq.tabs[step.who % seq.tabs.length] as Tab;
  switch (step.do) {
    case "send":
      if (tab.online) return deliver(seq, tab);
      if (!tab.kept && tab.pending.length > 0) tab.kept = tab.leave();
      return;
    case "offline":
      tab.online = false;
      return;
    case "online":
      tab.online = true;
      return deliver(seq, tab);
    case "read":
      if (tab.online && tab.settled) await readAgain(seq, tab);
      return;
    default: {
      const wire = gesture(tab, step, seq.ids);
      if (wire.length > 0) tab.push(wire);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The people, the board, and a sequence played on a page of its own.
// ---------------------------------------------------------------------------------------------

interface World {
  people: RealAuthClient[];
  projectId: string;
  secret: string;
  boards: number;
  organizationId: string;
  ownerId: string;
}

async function projectOf(owner: RealAuthClient) {
  const made = await owner.call<Answer<{ id: string }>>("/api/v1/projects", {
    name: "Pomelo",
    logo: { color: "#ff7a45" },
  });
  return made.json.data.id;
}

/** Nathaniel owns Cod'Hash and Pomelo; Julian and Jérôme edit with him; his agent writes screens. */
async function world(): Promise<World> {
  const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
  const people = [owner.client];
  for (const email of ["julian@test.dev", "jerome@test.dev"]) {
    const person = await insertTestUser({ email });
    await addTestMember(owner.organizationId, person.id, "editor");
    const client = new RealAuthClient(app);
    await client.signIn(email);
    await client.call("/api/auth/organization/set-active", {
      organizationId: owner.organizationId,
    });
    people.push(client);
  }
  const projectId = await projectOf(owner.client);
  const secret = (
    await insertTestAgentLink(owner.userId, owner.organizationId, { projects: [projectId] })
  ).secret;
  return {
    people,
    projectId,
    secret,
    boards: 0,
    organizationId: owner.organizationId,
    ownerId: owner.userId,
  };
}

/** A board of its own for each sequence, a project more before one holds too many. */
async function freshPage(w: World): Promise<{ pageId: string; ids: Map<Name, string> }> {
  const [owner] = w.people as [RealAuthClient];
  if (w.boards >= 150) {
    w.projectId = await projectOf(owner);
    w.secret = (
      await insertTestAgentLink(w.ownerId, w.organizationId, { projects: [w.projectId] })
    ).secret;
    w.boards = 0;
  }
  w.boards++;
  const board = await owner.call<Answer<{ id: string; page: { id: string } }>>(
    `/api/v1/projects/${w.projectId}/boards`,
    { name: "Maquettes app" },
  );
  const boardId = board.json.data.id;
  const pageId = board.json.data.page.id;
  const ids = new Map<Name, string>(
    (["Z", "S1", "S2", "N1", "N2"] as const).map((name) => [name, crypto.randomUUID()]),
  );
  const id = (name: Name) => ids.get(name) as string;
  const made = await owner.call<Answer<PageChangesResultDTO>>(
    `/api/v1/pages/${pageId}/changes`,
    {
      changes: [
        { op: "create", id: id("Z"), kind: "zone", name: "Z", x: 0, y: 0, w: 3000, h: 2000 },
        {
          op: "create",
          id: id("S1"),
          kind: "section",
          parentId: id("Z"),
          name: "S1",
          x: 100,
          y: 100,
          w: 2000,
          h: 1500,
        },
        {
          op: "create",
          id: id("S2"),
          kind: "section",
          parentId: id("S1"),
          name: "S2",
          x: 200,
          y: 200,
          w: 1000,
          h: 1000,
        },
        note(id("N1"), "N1", 2500, 1700),
        note(id("N2"), "N2", 5000, 0),
      ],
    },
    { "idempotency-key": crypto.randomUUID() },
  );
  if (made.json.data.applied !== 5) throw new Error(`the tree: ${JSON.stringify(made.json)}`);
  // The screens come from an agent, as the product writes them.
  const placed: [Name, Name | null, number, number][] = [
    ["E1", "S2", 300, 300],
    ["E2", "S1", 1300, 300],
    ["E3", "Z", 2300, 300],
    ["E4", null, 4000, 0],
  ];
  for (const [name, parent, x, y] of placed) {
    const written = await PUT<Answer<{ id: string }>>(
      app,
      `/api/v1/boards/${boardId}/screens/${name.toLowerCase()}.html`,
      { html: screenHtml(name), pageId, parentId: parent ? id(parent) : null, x, y },
      withAgent(w.secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
    );
    if (written.status !== 200) throw new Error(`${name}: ${JSON.stringify(written.json)}`);
    ids.set(name, written.json.data.id);
  }
  return { pageId, ids };
}

function note(id: string, text: string, x: number, y: number): Wire {
  return { op: "create", id, kind: "object", object: { kind: "note", text }, x, y, w: 100, h: 100 };
}

/** `steps` played by `count` people on a fresh page, then everyone back online and sent. */
async function sequence(w: World, count: number, steps: readonly Step[]): Promise<Report> {
  // Hundreds of sequences a minute: a person's write budget (`auth/middleware.ts`) is not tested here.
  await db.delete(throttle);
  const { pageId, ids } = await freshPage(w);
  const tabs: Tab[] = [];
  for (let who = 0; who < count; who++) {
    const client = w.people[who] as RealAuthClient;
    const read = await client.call<Answer<PageDTO>>(`/api/v1/pages/${pageId}`);
    tabs.push(new Tab(who, client, read.json.data));
  }
  const ending: Step[] = tabs.flatMap((tab): Step[] => [
    { who: tab.who, do: "online" },
    { who: tab.who, do: "send" },
  ]);
  const all = [...steps.map((step) => ({ ...step, who: step.who % count })), ...ending];
  const seq: Sequence = {
    pageId,
    ids,
    tabs,
    wrote: new Map(),
    steps: all,
    at: 0,
    report: {
      violations: [],
      batches: 0,
      changes: 0,
      setAside: 0,
      forNothing: [],
      refused: [],
    },
  };
  for (; seq.at < all.length; seq.at++) await play(seq, all[seq.at] as Step);
  return seq.report;
}

// ---------------------------------------------------------------------------------------------
// The generator.
// ---------------------------------------------------------------------------------------------

const who = fc.nat({ max: 2 });
const target = fc.constantFrom<Name>(...TREE, ...MADE);
const container = fc.constantFrom<Name>("Z", "S1", "S2", ...MADE);
const delta = fc.integer({ min: -60, max: 60 });

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ who, do: fc.constant("move" as const), target, dx: delta, dy: delta }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ who, do: fc.constant("resize" as const), target, d: delta }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      who,
      do: fc.constant("rename" as const),
      target,
      to: fc.constantFrom("Accueil", "Panier", "Profil"),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      who,
      do: fc.constant("reparent" as const),
      target,
      into: fc.option(container, { nil: null }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      who,
      do: fc.constant("remove" as const),
      target,
      release: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ who, do: fc.constant("restore" as const), target: container }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      who,
      do: fc.constant("create" as const),
      kind: fc.constantFrom("section" as const, "note" as const),
      in: container,
      as: fc.constantFrom<Name>(...MADE),
    }),
  },
  { weight: 4, arbitrary: fc.record({ who, do: fc.constant("send" as const) }) },
  { weight: 1, arbitrary: fc.record({ who, do: fc.constant("offline" as const) }) },
  { weight: 1, arbitrary: fc.record({ who, do: fc.constant("online" as const) }) },
  { weight: 2, arbitrary: fc.record({ who, do: fc.constant("read" as const) }) },
);

const SLICES = Number(process.env.BOARDS_PROPS_SLICES ?? 12);
const RUNS = Number(process.env.BOARDS_PROPS_RUNS ?? 25);
const SEED = Number(process.env.BOARDS_PROPS_SEED ?? Math.floor(Math.random() * 2 ** 31));
/**
 * A slice's own time, past the suite's 15 s: it looks for an inconsistency, not a speed, and one cut
 * short on a loaded machine still writes while the next empties the database, which then fails too.
 */
const SLICE_MS = 60_000;
const SHRINK = process.env.BOARDS_PROPS_SHRINK === "1";

const totals = {
  sequences: 0,
  steps: 0,
  batches: 0,
  changes: 0,
  setAside: 0,
  forNothing: Object.fromEntries(FOR_NOTHING.map((kind) => [kind, 0])) as Record<
    ForNothing,
    number
  >,
  refused: 0,
};
/** `BOARDS_PROPS_FIND=<kind>`: a sequence setting aside one of that kind fails, to shrink it. */
const FIND = process.env.BOARDS_PROPS_FIND;
afterAll(() => {
  console.log(`boards.properties: seed ${SEED}, ${JSON.stringify(totals)}`);
});

const tally = (report: Report, steps: number) => {
  totals.sequences++;
  totals.steps += steps;
  totals.batches += report.batches;
  totals.changes += report.changes;
  totals.setAside += report.setAside;
  for (const one of report.forNothing) totals.forNothing[one.kind]++;
  totals.refused += report.refused.length;
};

// ---------------------------------------------------------------------------------------------
// The cases.
// ---------------------------------------------------------------------------------------------

const send = (person: number): Step => ({ who: person, do: "send" });

/** The three found by reading the code, each born of the fix before, and a fourth. */
const FIXED: Record<string, { people: number; steps: Step[] }> = {
  "a release then a move of a screen it held, in one batch, past another's move of that screen": {
    people: 2,
    steps: [
      { who: 1, do: "move", target: "E1", dx: 30, dy: 30 },
      send(1),
      { who: 0, do: "remove", target: "S2", release: true },
      { who: 0, do: "move", target: "E1", dx: -20, dy: 0 },
      send(0),
    ],
  },
  "a resize kept, a delete queued, while another moves something inside": {
    people: 2,
    steps: [
      { who: 0, do: "offline" },
      { who: 0, do: "resize", target: "S1", d: 20 },
      send(0),
      { who: 0, do: "remove", target: "S1", release: false },
      { who: 1, do: "move", target: "E2", dx: 30, dy: 30 },
      send(1),
      { who: 0, do: "online" },
    ],
  },
  "another's screen carried by my kept move, then my queued remove": {
    people: 2,
    steps: [
      { who: 1, do: "reparent", target: "E4", into: "Z" },
      send(1),
      { who: 0, do: "offline" },
      { who: 0, do: "move", target: "Z", dx: 40, dy: 0 },
      send(0),
      { who: 0, do: "remove", target: "Z", release: false },
      { who: 0, do: "online" },
    ],
  },
  "another renames a section held inside, then my stale remove": {
    people: 2,
    steps: [
      { who: 1, do: "rename", target: "S2", to: "Leur nom" },
      send(1),
      { who: 0, do: "remove", target: "Z", release: false },
      send(0),
    ],
  },
};

describe("a stale batch never loses what it has not seen", () => {
  for (const [name, { people, steps }] of Object.entries(FIXED)) {
    it(`BRD-29 to BRD-34, fixed: ${name}`, async () => {
      const w = await world();
      const report = await sequence(w, people, steps);
      tally(report, steps.length);
      expect(report.violations).toEqual([]);
      expect(report.refused).toEqual([]);
      // The case reached the server as told: the stale change was set aside.
      expect(report.setAside).toBeGreaterThan(0);
    });
  }

  for (let slice = 0; slice < SLICES; slice++) {
    it(
      `BRD-29 to BRD-34, at random: slice ${slice + 1} of ${SLICES}, seed ${SEED + slice}`,
      async () => {
        const w = await world();
        await fc.assert(
          fc.asyncProperty(
            fc.integer({ min: 2, max: 3 }),
            fc.array(stepArb, { minLength: 4, maxLength: 24 }),
            async (people, steps) => {
              const report = await sequence(w, people, steps);
              tally(report, steps.length);
              const found = report.forNothing.filter((one) => one.kind === FIND);
              if (report.violations.length > 0 || found.length > 0) {
                throw new Error(
                  [
                    `${people} people, steps:`,
                    ...steps.map((step) => `  ${show({ ...step, who: step.who % people })}`),
                    ...report.violations,
                    ...found.map((one) => one.detail),
                  ].join("\n"),
                );
              }
            },
          ),
          { seed: SEED + slice, numRuns: RUNS, endOnFailure: !SHRINK },
        );
      },
      SLICE_MS,
    );
  }
});
