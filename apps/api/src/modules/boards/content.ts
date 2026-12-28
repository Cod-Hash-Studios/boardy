import type {
  BoardCardDTO,
  PageDTO,
  PlayScreenDTO,
  PrototypeDTO,
  ScreenPlaceDTO,
} from "@app/types/modules/boards/dto";
import type { Facet, SkipReason } from "@app/types/modules/boards/enums";
import type { ScreenChange } from "@app/types/modules/boards/inputs";
import type { LiveChangedSubject, LiveWritten } from "@app/types/modules/live/dto";
import { defineHook } from "../../common/hooks";
import type { Executor, Grant, Tx } from "../../db/tenant";
import type { AgentActor, PersonActor } from "../audit";
import type { Caller } from "../auth";
import { type BoardRow, lockBoard } from "./queries";

/** A zone or a section moved by `(dx, dy)`: the screens it holds, at any depth, follow (BRD-04). */
export interface HeldMove {
  nodeIds: readonly string[];
  dx: number;
  dy: number;
}

export interface Skipped {
  id: string;
  reason: SkipReason;
  /** With `changed` alone: the facet another wrote since the change's base. */
  facet?: Facet;
}

/** Screens sent to another page, moved alike: those named, under `parentId`, or all that `holders` hold. */
export interface SentScreens {
  which: { ids: readonly string[]; parentId: string | null } | { holders: readonly string[] };
  dx: number;
  dy: number;
}

/** What a page's screens are to `boards`: `screens`, above it, fills it. */
export interface PageContent {
  /** Each page's screens, in the board's order, and its far view's tiles, for `PageDTO`. */
  read(
    grant: Grant,
    pageIds: readonly string[],
    tx?: Executor,
  ): Promise<Map<string, { screens: ScreenPlaceDTO[]; far: PageDTO["far"] }>>;
  /**
   * The batch's screens, in its transaction, in this order: first every held
   * move, each screen a moved zone or section holds shifted by it; then the screen changes in the
   * batch's order, each place absolute. A screen the client also moved by hand ends where its own
   * change put it: the later absolute move wins. A change naming a screen archived or removed since is
   * answered `gone` in `skipped`, never refused. A change whose `base` is older than its screen's
   * stamp as locked, before any write of the batch, is set aside `changed`, before any other reason.
   * Each place written, the held shifts' included, is stamped with `revision`, the batch's.
   */
  apply(
    grant: Grant,
    actor: PersonActor | AgentActor,
    pageId: string,
    changes: readonly ScreenChange[],
    held: readonly HeldMove[],
    revision: number,
    tx: Executor,
    /**
     * The screens' stamps as the batch read them before its first write, when it did (a zone or a
     * section changed): a release of the batch's own has stamped since, and must not set aside its
     * next change. Absent, the stamps as `apply` locks them, before any screen is written.
     */
    loaded?: ReadonlyMap<string, number>,
  ): Promise<{ applied: number; skipped: Skipped[] }>;
  /**
   * The screens a zone or a section holds, moved to `toParentId` (`null`: the page) at their places,
   * in the batch's transaction, before the batch archives the holder.
   */
  releaseScreens(
    grant: Grant,
    pageId: string,
    holderId: string,
    toParentId: string | null,
    revision: number,
    tx: Executor,
  ): Promise<void>;
  /**
   * Each shown screen of the page, its holder and the revision that last placed it, read before the
   * batch's first write when it holds a change of a zone or a section: a container's `remove` is
   * judged on what it holds, and one set aside keeps its screens. A plain
   * select: every writer of a place runs under the page's lock the batch holds.
   */
  placeStamps(
    grant: Grant,
    pageId: string,
    tx: Executor,
  ): Promise<
    {
      id: string;
      parentNodeId: string | null;
      placeChangedIn: number;
      x: number;
      y: number;
      starts: boolean;
    }[]
  >;
  /** Where a shown screen of the board lies: its page, and the zone or section that holds it. */
  placeOf(
    grant: Grant,
    boardId: string,
    screenId: string,
  ): Promise<{ pageId: string; parentId: string | null } | null>;
  /** The screens some zones and sections hold themselves that wait in the archives by their own entry. */
  archivedIn(grant: Grant, holders: readonly string[], tx: Executor): Promise<string[]>;
  /**
   * Screens sent to another page of their board (BRD-72), in the transaction that holds both pages,
   * their content untouched. What a section holds goes whole, what waits in the archives included.
   * None starts a prototype there but `starts`.
   */
  sendScreens(
    grant: Grant,
    boardId: string,
    pages: { from: string; to: string },
    sent: readonly SentScreens[],
    landing: { revision: number; starts: string | null },
    tx: Executor,
  ): Promise<void>;
  /**
   * A page's screens as the prototype plays them, in the board's order, each address signed (PRO-01),
   * with the zone or section that holds each. For a publication, each address is its own, which
   * opens what it shows alone (BRD-71).
   */
  play(
    grant: Grant,
    pageId: string,
    publicationId?: string,
  ): Promise<{ parentId: string | null; screen: PlayScreenDTO }[]>;
  /** Where a page's prototype starts, and which of its screens opens which (PRO-11, PRO-12). */
  prototype(grant: Grant, pageId: string): Promise<PrototypeDTO>;
  /** The seal of the files the caller's screens on a board may name (`BoardDTO.filesSeal`). */
  filesSeal(caller: Caller, board: { id: string; projectId: string }): Promise<string>;
  /** The images placed on a board (BRD-06), each by its key, at a signed address its page read answers. */
  fileUrls(
    grant: Grant,
    boardId: string,
    fileKeys: readonly string[],
  ): Promise<Map<string, string>>;
  /**
   * An image object about to name a key, in the batch's transaction, under the board's lock: `ok` once
   * the key counts in the bounds, `bounds` when counting it again would pass them, `gone` when no file
   * of the board has it.
   */
  claimImage(
    grant: Grant,
    boardId: string,
    fileKey: string,
    tx: Executor,
  ): Promise<"ok" | "bounds" | "gone">;
  /** After a batch that placed, changed or removed images: which of the board's files count now. */
  settleImages(grant: Grant, boardId: string, tx: Executor): Promise<void>;
}

/**
 * The rule: a facet stamped past the change's base was written
 * by another batch since the sender's view. No base (a tab of the build before), or nothing loaded
 * (a thing created by this batch, or gone), judges nothing.
 */
export function changedSince(stamp: number | undefined, base: number | undefined): boolean {
  return base !== undefined && stamp !== undefined && stamp > base;
}

/**
 * A file of a board's synced folder written or deleted, after its write commits: its folder's path
 * and new hash, `null` once deleted. Told by `screens`, carried
 * by `live` to the rooms of `boardIds`, so declared here, below both.
 */
export interface FolderChange {
  boardIds: readonly string[];
  subject: LiveChangedSubject;
  path: string;
  sha256: string | null;
  /** A screen an agent wrote, and what it changed of it. */
  written?: LiveWritten;
}
export type FolderChanged = (grant: Grant, change: FolderChange) => void;

/** Declared here, told by `screens`, filled by `live`. */
export const folderChangedHook = defineHook<FolderChanged>("boards.folderChanged");

/** Declared here, filled by `screens`, which sits above `boards` (`docs/ARCHITECTURE.md`). */
export const pageContentHook = defineHook<PageContent>("boards.pageContent");

/** One figure for many boards in one query: what a board's card counts (PRJ-08). */
export type BoardFigure = (
  grant: Grant,
  boardIds: readonly string[],
) => Promise<Map<string, number>>;

/** Each board's preview, drawn by `screens` from its first page (PRJ-08): its signed address, by board. */
export type BoardPreviews = (
  grant: Grant,
  boards: readonly { id: string; projectId: string }[],
) => Promise<Map<string, string>>;

/** The screens each board was last written in, their images signed (PRJ-08), by board. */
export type BoardCovers = (
  grant: Grant,
  boards: readonly { id: string; projectId: string }[],
) => Promise<Map<string, NonNullable<BoardCardDTO["covers"]>>>;

/**
 * Told in a write's transaction, which holds the board, before anything of what the board shows is
 * written: `versions` keeps the state a pause or an agent's pass left as a version (HIS-01, AGT-09).
 */
export type BoardWrite = (caller: Caller, board: BoardRow, tx: Tx) => Promise<void>;

export const boardWriteHook = defineHook<BoardWrite>("boards.write");

/**
 * The board held for a write of what it shows, a person's by hand as an agent's: locked, then told
 * to `versions` before the write. `null` once the board is gone or archived.
 */
export async function holdBoard(caller: Caller, id: string, tx: Tx): Promise<BoardRow | null> {
  const board = await lockBoard(caller.grant, id, tx);
  if (board) await boardWriteHook.get()(caller, board, tx);
  return board;
}

/** Declared here, filled by `screens`. */
export const boardFiguresHook = defineHook<{
  screens: BoardFigure;
  previews: BoardPreviews;
  covers: BoardCovers;
}>("boards.figures");
