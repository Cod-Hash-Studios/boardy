import type { PageChange as WireChange } from "@app/data/modules/boards/hooks";
import type { BoardNodeDTO, PageChangesResultDTO, PageDTO } from "@app/types/modules/boards/dto";
import type { Facet as Side } from "@app/types/modules/boards/enums";
import { FACETS, nodeChangeSchema, screenChangeSchema } from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import type { VersionDetailDTO } from "@app/types/modules/versions/dto";
import { applyChanges } from "./engine/apply";
import { heldOf, type PageChange, unsigned } from "./engine/changes";
import { type Facet, type Label, labelOf } from "./engine/history";
import type {
  ApplyResult,
  PageNode,
  PageSnapshot,
  PageStore,
  ScreenPlace,
} from "./engine/page-store";

/**
 * The engine's page over the API: the
 * snapshot is the page as `GET /api/v1/pages/{id}` answered it, a gesture is
 * applied at once, optimistically, and its batch handed to `usePageChanges`,
 * which sends it once the editor pauses and keeps a failed one on screen until
 * it goes through (BRD-10). The engine's changes map onto the wire's one to
 * one; what differs is said where it is mapped.
 */
export class ApiPageStore implements PageStore {
  #snapshot: PageSnapshot;
  /**
   * The revision of the last read the server answered: the snapshot's own `revision` counts the
   * batches applied here, a number of another kind.
   */
  #serverRevision: number;
  /**
   * What my own answers advanced since the drawn read, per object and facet: the page revision
   * through which the tab knows it. Emptied by each
   * read drawn, which is the whole truth at its revision.
   */
  readonly #seen = new Map<string, Partial<Record<Side, number>>>();
  /** The revision of the last answer: a read below it would undo my applied changes on screen. */
  #lastAnswer = 0;
  /** What each container released by my batch held as it left: the release stamps their places. */
  readonly #released = new Map<string, string[]>();
  /**
   * Each zone or section my gesture deleted, by how a sentence names it: the page drawn no longer
   * shows it by the time the delete leaves, nor when its answer says it was set aside.
   */
  readonly #deleted = new Map<string, Label>();
  readonly #listeners = new Set<() => void>();
  #send: (...changes: WireChange[]) => void;

  constructor(page: PageDTO, send: (...changes: WireChange[]) => void) {
    this.#snapshot = fromPage(page);
    this.#serverRevision = page.revision;
    this.#send = send;
  }

  /**
   * `change` as it leaves (`usePageChanges`' `withBase`), with the base of each facet it writes: one
   * integer, the page revision through which the drawn page knows it, or one per facet on a remove;
   * none on a create or a restore.
   */
  withBase = (change: WireChange): WireChange => {
    if (change.op === "create" || change.op === "restore") return change;
    if (change.op === "remove") return { ...change, base: this.#removeBase(change.id) };
    return { ...change, base: this.#known(change.id, FACETS[change.op][0] ?? "place") };
  };

  #known(id: string, side: Side): number {
    return this.#seen.get(id)?.[side] ?? this.#serverRevision;
  }

  /**
   * A remove writes both facets: a base for each, so my own move never sets my delete aside. A
   * zone's or a section's is judged on everything it holds too, which my answers never fully show
   * (another's screen put in it and carried by my move, one made in it I never saw): both its bases
   * are the last read drawn, the one revision at or below every stamp the tab did not see. My own
   * change of it since that read then sets my delete aside, said as such (`deletedOf`), until the
   * next read.
   */
  #removeBase(id: string): { place: number; look: number } {
    const node = this.#snapshot.nodes.get(id);
    if (this.#deleted.has(id) || (node && node.kind !== "object")) {
      return { place: this.#serverRevision, look: this.#serverRevision };
    }
    return { place: this.#known(id, "place"), look: this.#known(id, "look") };
  }

  /** A zone or a section my gesture deleted, named as it was, until its delete is answered. */
  deletedOf(id: string): Label | undefined {
    return this.#deleted.get(id);
  }

  /**
   * My batch answered: each facet a change of it wrote, unless set aside `changed`, is known at the
   * answer's revision. The server judges the stamp before every other reason, so a skip of another
   * reason proves no one else wrote it since my base either. A create that passed, and a restore,
   * stamped both facets of their row alone.
   */
  answered(batch: readonly WireChange[], answer: PageChangesResultDTO): void {
    const setAside = new Set(
      answer.skipped.filter((one) => one.reason === "changed").map((one) => one.id),
    );
    const skipped = new Set(answer.skipped.map((one) => one.id));
    for (const change of batch) {
      if (setAside.has(change.id)) continue;
      // A create or a restore stamped its row only when it passed.
      if ((change.op === "create" || change.op === "restore") && skipped.has(change.id)) continue;
      // A release stamped the place of what its container held: the store kept it as it sent it.
      if (change.op === "remove" && change.release && !skipped.has(change.id)) {
        for (const id of this.#released.get(change.id) ?? []) this.#see(id, ["place"], answer);
      }
      const sides: readonly Side[] =
        change.op === "create" || change.op === "restore" ? ["place", "look"] : FACETS[change.op];
      this.#see(change.id, sides, answer);
    }
    for (const change of batch) {
      if (change.op !== "remove") continue;
      this.#released.delete(change.id);
      this.#deleted.delete(change.id);
    }
    this.#lastAnswer = Math.max(this.#lastAnswer, answer.revision);
  }

  #see(id: string, sides: readonly Side[], answer: PageChangesResultDTO): void {
    const seen = { ...this.#seen.get(id) };
    for (const side of sides) seen[side] = Math.max(seen[side] ?? 0, answer.revision);
    this.#seen.set(id, seen);
  }

  /** The write the batches leave through, its identity renewed by React. */
  set sender(send: (...changes: WireChange[]) => void) {
    this.#send = send;
  }

  read = (): PageSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  apply = (changes: readonly PageChange[]): ApplyResult => {
    const before = this.#snapshot;
    const result = applyChanges(before, changes);
    if (result.applied.length === 0) return result;
    this.#snapshot = result.snapshot;
    const wire = toWire(before, result.snapshot, result.applied);
    for (const change of wire) {
      if (change.op !== "remove") continue;
      if (change.release) this.#released.set(change.id, heldBy(before, change.id));
      if (before.nodes.get(change.id)?.kind !== "object" && before.nodes.has(change.id))
        this.#deleted.set(change.id, labelOf(before, change.id));
    }
    if (wire.length) this.#send(...wire);
    this.#notify();
    return result;
  };

  /**
   * The page as the server holds it now, read again: it replaces what is drawn when it is strictly
   * newer than the last read. The editor calls it only while no gesture waits to be sent, so a read
   * never undoes one, and an older answer arriving late never takes a newer one's place.
   */
  receive(page: PageDTO): void {
    if (page.id !== this.#snapshot.pageId || page.revision < this.#serverRevision) return;
    // Older than my last answer: drawn, it would show my applied changes undone.
    if (page.revision < this.#lastAnswer) return;
    if (page.revision > this.#serverRevision) this.replace(page);
    else this.#refreshContent(page);
  }

  /**
   * A read at the same revision: the places are the same, but what a screen shows may be newer, a
   * part it includes written again or its image drawn, which raise no page revision. Those alone
   * are taken, each only when newer, so a place moved here and not yet sent is never undone.
   */
  #refreshContent(page: PageDTO): void {
    const read = fromPage(page).screens;
    let screens: Map<string, ScreenPlace> | null = null;
    for (const [id, now] of this.#snapshot.screens) {
      const fresh = read.get(id);
      if (!fresh) continue;
      const newer = Number(fresh.version) > Number(now.version);
      const drawn =
        fresh.previewVersion !== null &&
        fresh.previewVersion !== now.previewVersion &&
        Math.abs(fresh.w - now.w) < 1;
      // A drawing's clip is recorded after it.
      const same = fresh.previewVersion === now.previewVersion;
      const recorded = fresh.clip && !now.clip && same;
      // So is its sharp image, where the drawing was made before there were any.
      const sharpened = fresh.sharpUrl && !now.sharpUrl && same;
      if (!newer && !drawn && !recorded && !sharpened) continue;
      screens ??= new Map(this.#snapshot.screens);
      screens.set(id, {
        ...now,
        url: fresh.url,
        byAgent: fresh.byAgent,
        ...(newer ? { version: fresh.version } : {}),
        // A new drawing whole: its images, the name they are kept under, and what it found.
        ...(drawn
          ? {
              previewUrl: fresh.previewUrl,
              previewVersion: fresh.previewVersion,
              thumbUrl: fresh.thumbUrl,
              largeUrl: fresh.largeUrl,
              sharpUrl: fresh.sharpUrl,
              far: fresh.far,
              drawing: fresh.drawing,
              stillUrl: fresh.stillUrl,
              drawnWarnings: fresh.drawnWarnings,
            }
          : {}),
        ...(drawn || recorded ? { clip: fresh.clip } : {}),
        ...(sharpened ? { sharpUrl: fresh.sharpUrl } : {}),
      });
    }
    if (!screens) return;
    const { far } = page;
    this.#snapshot = { ...this.#snapshot, far, screens, revision: this.#snapshot.revision + 1 };
    this.#notify();
  }

  /**
   * The page as read, whatever was drawn: after a batch the server refused, which drew a page it
   * never held. The editor calls it once no gesture waits, as it calls `receive`.
   */
  replace(page: PageDTO): void {
    // At or above the last read: an older answer would pin a page the server has moved past.
    if (page.id !== this.#snapshot.pageId || page.revision < this.#serverRevision) return;
    if (page.revision < this.#lastAnswer) return;
    this.#serverRevision = Math.max(this.#serverRevision, page.revision);
    this.#seen.clear();
    this.#snapshot = { ...fromPage(page), revision: this.#snapshot.revision + 1 };
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

/**
 * What a container's release stamps: the nodes it holds, at any depth (its sections move up with
 * what they hold), and the screens it holds itself, as `before` held them.
 */
function heldBy(before: PageSnapshot, id: string): string[] {
  const screens = [...before.screens.values()].filter((one) => one.parentId === id);
  return [...nodesInside(before, id), ...screens.map((one) => one.id)];
}

/** The nodes a container holds, at any depth. */
function nodesInside(snapshot: PageSnapshot, id: string): string[] {
  const inside = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const node of snapshot.nodes.values())
      if (node.parentId && inside.has(node.parentId) && !inside.has(node.id)) {
        inside.add(node.id);
        grew = true;
      }
  }
  inside.delete(id);
  return [...inside];
}

/**
 * The page as the engine reads it: each screen's live address and its image from afar, signed again
 * on every read, with what they show (`version`, `imageAt`), which alone reloads them.
 */
export function fromPage(page: PageDTO): PageSnapshot {
  return {
    pageId: page.id,
    revision: page.revision,
    far: page.far,
    nodes: new Map(page.nodes.map((node) => [node.id, toNode(node)])),
    screens: new Map(
      page.screens.map((screen): [string, ScreenPlace] => {
        const own = screen.imageW === null || Math.abs(screen.imageW - screen.w) < 1;
        const { x, y, w, h } = screen;
        return [
          screen.id,
          {
            id: screen.id,
            parentId: screen.parentId,
            name: screen.title,
            x,
            y,
            w,
            h,
            url: screen.url,
            // An image drawn at another width is never stretched: the screen waits for its own.
            previewUrl: own ? screen.imageUrl : null,
            thumbUrl: own ? screen.thumbUrl : null,
            largeUrl: own ? screen.largeUrl : null,
            sharpUrl: own ? screen.sharpUrl : null,
            // Where it was drawn there, wherever a hand takes it since.
            far: own && screen.far ? { ...screen.far, box: { x, y, w, h } } : null,
            // Its content's revision, raised by a write of its file or of a part it includes.
            version: String(screen.version),
            previewVersion: own && screen.imageUrl ? (screen.imageAt ?? screen.writtenAt) : null,
            drawing: own && screen.imageUrl ? screen.imageAt : null,
            byAgent: screen.writtenByAgent,
            writtenAt: screen.writtenAt,
            drawnWarnings: [...screen.drawnWarnings, ...screen.faults],
            stillUrl: screen.stillUrl,
            clip: own ? clipOf(screen) : null,
            ...heldOf(screen),
          },
        ];
      }),
    ),
  };
}

/** A screen's clip, at the scale it was recorded at (`recordClip()`, the API's). */
function clipOf({ clipUrl: url, w, frameH: h }: PageDTO["screens"][number]): ScreenPlace["clip"] {
  return url ? { url, h, scale: Math.min(1, SCREEN_LIMITS.clip.side / Math.max(w, h)) } : null;
}

/**
 * A version's page as the engine reads it (HIS-02), never written: a screen still the same shows as
 * the board shows it now; one rewritten since or gone has its frame alone, its name saying which.
 */
export function fromVersion(
  page: VersionDetailDTO["page"],
  said: { changed: string; gone: string },
): PageSnapshot {
  return {
    pageId: page.id,
    revision: 1,
    nodes: new Map(page.nodes.map((node) => [node.id, toNode(node)])),
    screens: new Map(
      page.screens.map((screen): [string, ScreenPlace] => [
        screen.id,
        {
          id: screen.id,
          parentId: screen.parentId,
          name: screen.state === "same" ? screen.title : `${screen.title} · ${said[screen.state]}`,
          x: screen.x,
          y: screen.y,
          w: screen.w,
          h: screen.h,
          url: screen.url,
          previewUrl:
            screen.imageW === null || Math.abs(screen.imageW - screen.w) < 1
              ? screen.imageUrl
              : null,
          version: screen.state,
          previewVersion: screen.imageUrl ? screen.state : null,
          byAgent: false,
          ...heldOf(screen),
        },
      ]),
    ),
  };
}

function toNode(node: BoardNodeDTO): PageNode {
  return {
    id: node.id,
    kind: node.kind,
    parentId: node.parentId,
    depth: node.depth,
    name: node.name,
    x: node.x,
    y: node.y,
    w: node.w,
    h: node.h,
    object: node.object,
    color: node.color,
    ...heldOf(node),
  };
}

/** What a redraw is written in: every field of a drawing is known here, so it is stored as sent. */
const FORMAT = 2;

/**
 * The engine's applied changes as the wire's, in the order the server needs:
 * the server moves what a zone or a section holds with it (BRD-04), so every
 * move goes first, a container's before those of what it holds, which are then
 * absolute places they already stand at. A reparent carries the place the
 * section ends at, which the wire asks for.
 */
export function toWire(
  before: PageSnapshot,
  after: PageSnapshot,
  applied: readonly PageChange[],
): WireChange[] {
  const depth = (id: string) => before.nodes.get(id)?.depth ?? 0;
  const restores = applied.filter((change) => change.type === "node.restore");
  const moves = applied
    .filter((change) => change.type === "node.move")
    .sort((a, b) => depth(a.id) - depth(b.id));
  const rest = applied.filter(
    (change) => change.type !== "node.move" && change.type !== "node.restore",
  );
  const wire = (changes: readonly PageChange[]) =>
    changes.flatMap((change) => toWireOne(after, change) ?? []);
  const whole = wire([...restores, ...moves, ...rest]);
  if (whole.length <= BOARD_LIMITS.changesPerBatch) return whole;
  // More than a batch: what the first one's containers carried would come in the next stamped by it,
  // and be set aside as someone else's. Left out, it stands where they carried it.
  const by = shiftsOf(before, applied);
  const carried = (change: PageChange) => {
    if (change.type !== "node.move" && change.type !== "screen.move") return false;
    const { id } = change;
    const holder = (before.nodes.get(id) ?? before.screens.get(id))?.parentId;
    const [own, its] = [by.get(id), holder ? by.get(holder) : undefined];
    return own && its ? Math.abs(own.dx - its.dx) + Math.abs(own.dy - its.dy) < 0.01 : false;
  };
  return wire([...restores, ...moves, ...rest].filter((change) => !carried(change)));
}

/** By how much each thing a gesture moved went. */
function shiftsOf(before: PageSnapshot, applied: readonly PageChange[]) {
  const by = new Map<string, { dx: number; dy: number }>();
  for (const change of applied) {
    if (change.type !== "node.move" && change.type !== "screen.move") continue;
    const was = before.nodes.get(change.id) ?? before.screens.get(change.id);
    if (was) by.set(change.id, { dx: change.x - was.x, dy: change.y - was.y });
  }
  return by;
}

/**
 * The fields a change names, as the server would store them: `toWireOne`'s output parsed by the
 * wire's own schema, so a drawing without its addresses, a screen's sides through `screenSide` and a
 * name's trim have one home. The history compares what a gesture left with the page now through
 * it (`engine/history.ts`): the optimistic page and its read back then compare equal. A screen's
 * height is its drawing's, never compared. Null for a change the wire never carries.
 */
export function wireFacet(change: PageChange, snapshot: PageSnapshot): Facet | null {
  const wire = toWireOne(snapshot, change);
  if (!wire) return null;
  const screen = change.type.startsWith("screen.");
  const parsed = (screen ? screenChangeSchema : nodeChangeSchema).safeParse(wire);
  if (!parsed.success) return null;
  const { op, id: _id, ...fields } = parsed.data as Record<string, unknown> & { op: string };
  if (op === "resizeScreen") {
    const { h: _h, ...placed } = fields;
    return placed;
  }
  return fields;
}

function toWireOne(after: PageSnapshot, change: PageChange): WireChange | null {
  switch (change.type) {
    case "node.restore":
      return { op: "restore", id: change.id };
    case "node.create": {
      const { node } = change;
      if (node.kind === "object") {
        if (!node.object) return null;
        return {
          op: "create",
          id: node.id,
          kind: "object",
          object: unsigned(node.object),
          ...(node.parentId === null ? {} : { parentId: node.parentId }),
          ...colour(node),
          ...rect(node),
        };
      }
      return {
        op: "create",
        id: node.id,
        kind: node.kind,
        parentId: node.parentId,
        name: node.name,
        ...heldOf(node),
        ...colour(node),
        ...rect(node),
      };
    }
    case "node.move":
      return { op: "move", id: change.id, x: change.x, y: change.y };
    case "node.resize":
      return { op: "resize", id: change.id, x: change.x, y: change.y, w: change.w, h: change.h };
    case "node.rename":
      return { op: "rename", id: change.id, name: change.name };
    case "node.recolor":
      return { op: "recolor", id: change.id, color: change.color };
    case "node.redraw":
      return { op: "redraw", id: change.id, object: unsigned(change.object), format: FORMAT };
    case "node.hold": {
      const { type: _type, id, ...hold } = change;
      return { op: "hold", id, ...wireHold(hold) };
    }
    case "screen.hold": {
      const { type: _type, id, ...hold } = change;
      return { op: "holdScreen", id, ...wireHold(hold) };
    }
    case "node.reparent": {
      const node = after.nodes.get(change.id);
      if (!node) return null;
      return { op: "reparent", id: change.id, parentId: change.parentId, x: node.x, y: node.y };
    }
    case "node.remove":
      return change.release
        ? { op: "remove", id: change.id, release: true }
        : { op: "remove", id: change.id };
    case "screen.move":
      return { op: "moveScreen", id: change.id, x: change.x, y: change.y };
    case "screen.resize":
      return {
        op: "resizeScreen",
        id: change.id,
        x: change.x,
        y: change.y,
        w: screenSide(change.w),
        h: screenSide(change.h),
      };
    case "screen.reparent": {
      const screen = after.screens.get(change.id);
      if (!screen) return null;
      return {
        op: "reparentScreen",
        id: change.id,
        parentId: change.parentId,
        x: screen.x,
        y: screen.y,
      };
    }
  }
}

/** The wire's groups are a list of its own. */
const wireHold = <T extends { readonly group?: readonly string[] | null }>({
  group,
  ...rest
}: T) => ({
  ...rest,
  ...(group === undefined ? {} : { group: group && [...group] }),
});

/** A screen's side within what its write allows (`SCREEN_LIMITS`). */
const screenSide = (side: number) =>
  Math.min(SCREEN_LIMITS.maxSize, Math.max(SCREEN_LIMITS.minSize, Math.round(side)));

/** A draft's own colour, named only when it has one: a node drawn has none. */
const colour = (node: { color?: string | null }) => (node.color ? { color: node.color } : {});

const rect = (r: { x: number; y: number; w: number; h: number }) => ({
  x: r.x,
  y: r.y,
  w: Math.max(0, r.w),
  h: Math.max(0, r.h),
});
