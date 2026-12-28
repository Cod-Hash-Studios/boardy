import { randomBytes } from "node:crypto";
import { type RealtimeChange, subjectOf } from "@app/types";
import type { Access } from "@app/types/modules/access/enums";
import type { LiveEvent, LiveOpenDTO } from "@app/types/modules/live/dto";
import type {
  LiveContext,
  LiveMovesInput,
  PublicMovesInput,
  PublicPresenceInput,
} from "@app/types/modules/live/inputs";
import { LIVE_LIMITS } from "@app/types/modules/live/limits";
import { organizationRoleOf } from "@app/utils/roles";
import { MINUTE, secondsOf } from "@app/utils/time";
import { addressBudgetKey, type ClientAddress } from "../../common/client-ip";
import { notFound, rateLimited } from "../../common/errors";
import { reportError } from "../../common/observability";
import type { Reach } from "../../common/reach";
import { signingSecret, signingSecrets } from "../../common/signatures";
import type { Grant } from "../../db/tenant";
import { accessBeforeArchive, accessOf, projectAccessesOf } from "../access";
import { type Caller, reachOf, type Standing } from "../auth";
import {
  boardOfPublicLink,
  boardPlayedBy,
  boardsHolding,
  type FolderChange,
  requireBoard,
} from "../boards";
import { consumeThrottle } from "../rate-limit";
import { currentHub, type HubStream } from "../realtime";
import { claimsOf, roomKey } from "./key";
import { deleteContext, readContext, touchContext } from "./queries";
import { type Connection, currentRooms, pendingQueue, type Rooms, roomPerson } from "./room";

/*
 * BRD-08: a board's room, one tab at a time. Nothing of it is stored: who is there, their cursors
 * and what they drag live in this process's memory and in the notifies between instances.
 */

export interface LiveRequest {
  signal: AbortSignal;
  standing: () => Promise<Standing | null>;
}

/**
 * A person's boards open at once on one instance, each tab a room; their links' rooms, all links
 * together, as many again, counted apart.
 */
const ROOMS_PER_PERSON = 8;

const roomGone = () => notFound("No such board", "BOARD_NOT_FOUND");

/**
 * A tab opens its board's room: who may view the board, a guest's share included. An agent link's
 * room listens alone (§5): no presence told, no key for moves, no context kept; its access read
 * through its link's scope as each heartbeat finds it.
 */
export async function openRoom(
  caller: Caller,
  boardId: string,
  address: ClientAddress | null,
  request: LiveRequest,
): Promise<AsyncIterable<LiveEvent>> {
  await requireBoard(caller, boardId, "view");
  const rooms = currentRooms();
  const hub = currentHub();
  const linkId = caller.agent?.linkId ?? null;
  // Valid for three heartbeats, given again at each: a tab whose access ended posts nothing for long.
  const keyOf = (id: string) =>
    linkId !== null
      ? null
      : roomKey(
          {
            connection: id,
            boardId,
            organizationId: caller.grant.organizationId,
            userId: caller.user.id,
            expiresAt: Date.now() + 3 * rooms.timings.heartbeatMs,
          },
          signingSecret(),
        );
  let connection: Connection | null = null;
  const queue = pendingQueue(() => queue.end());
  if (rooms.heldBy(caller.user.id, linkId === null ? "tabs" : "agents") >= ROOMS_PER_PERSON)
    throw rateLimited("Too many open boards", {
      policy: "live-rooms",
      limit: ROOMS_PER_PERSON,
      windowSeconds: 30,
      retryAfterSeconds: 30,
    });
  // Beside the tab's organization stream, so counted by the process, not against its person's five.
  const stream: HubStream = {
    userId: caller.user.id,
    address,
    companion: true,
    end: () => queue.end(),
  };
  const listener = await hub.admit(stream);
  const timers: ReturnType<typeof setInterval>[] = [];
  const end = () => queue.end();
  const close = () => {
    queue.end();
    for (const timer of timers) clearInterval(timer);
    request.signal.removeEventListener("abort", end);
    hub.release(stream);
    if (connection) {
      rooms.leave(connection);
      if (linkId === null)
        void deleteContext(caller.grant, connection.id).catch((error: unknown) =>
          reportError("a person's context could not be dropped", error),
        );
    }
  };
  try {
    const id = randomBytes(12).toString("base64url");
    connection = {
      id,
      agentLinkId: linkId,
      boardId,
      organizationId: caller.grant.organizationId,
      person: roomPerson(id, caller.user),
      listener,
      pageId: null,
      push: (event) => queue.push(event),
      end,
    };
    queue.push({
      type: "joined",
      connection: connection.id,
      key: keyOf(id),
      userId: caller.user.id,
      heartbeatMs: rooms.timings.heartbeatMs,
    });
    await rooms.join(connection);
  } catch (error) {
    close();
    throw error;
  }
  if (request.signal.aborted) end();
  else request.signal.addEventListener("abort", end, { once: true });
  const joined = connection;
  // Each heartbeat: the person still a member, the board still theirs, their tab still there.
  timers.push(
    setInterval(() => {
      void (async () => {
        const read = await standingAndAccess(caller, boardId, request).catch(() => undefined);
        // A database that did not answer ends nothing: the next beat asks again.
        if (queue.ended || read === undefined) return;
        if (read === null) {
          queue.push({ type: "ended", reason: "ACCESS_ENDED" });
          // Read before the room closes: the tab hears why.
          setTimeout(end, 0);
          return;
        }
        queue.push({ type: "heartbeat", key: keyOf(joined.id) });
        if (linkId === null)
          void touchContext(caller.grant, joined.id).catch((error: unknown) =>
            reportError("a person's context could not be kept", error),
          );
        rooms.stillHere(joined);
      })();
    }, rooms.timings.heartbeatMs),
  );

  async function* events(): AsyncGenerator<LiveEvent> {
    try {
      for (;;) {
        const next = await queue.next();
        if (next === null) return;
        yield next;
        if (next.type === "ended") return;
      }
    } finally {
      close();
    }
  }
  return events();
}

/** What one address may say of its visitors in a minute: ten tabs' heartbeats, and as many again twice of the screens they go through. */
const VISITS = { policy: "public-presence", limit: 180, windowSeconds: secondsOf(MINUTE) };

/**
 * BRD-41, BRD-08: who reads a board by its public link is told to those on it, as a visitor: a tab
 * named by their browser, no name, no picture, nothing of an account. They open no room and hear
 * nothing of anyone. A token that opens no board answers as no board. BRD-73: who plays the
 * prototype, by that link or a published one's address, is told with the screen before them; one the
 * token does not show is not, and the answer does not say so.
 */
export async function tellVisitor(
  input: PublicPresenceInput,
  address: ClientAddress | null,
): Promise<void> {
  const budget = await consumeThrottle(`public-presence:${addressBudgetKey(address)}`, VISITS);
  if (!budget.allowed) throw rateLimited("Too many requests", budget.throttled);
  const found = await boardPlayedBy(input.token, input.plays);
  if (!found) throw roomGone();
  // Its own prefix: a tab's name in a room is random letters and digits, never dotted.
  const connection = `v.${input.visitor}`;
  currentRooms().visitor(
    found.boardId,
    {
      person: { connection, userId: connection, name: "", image: null, visitor: true },
      pageId: found.played?.pageId ?? null,
      plays: found.played?.screenId,
    },
    input.leaving === true,
  );
}

/** The readers of public boards one address may move at once, each at a tab's pace. */
const READERS_AT_ADDRESS = 10;

/**
 * BRD-08: a visitor's cursor, told to those on the board as a tab's move is, spent on the same
 * budget per tab; the token says which board, read at each move so a link turned off stops it. The
 * visitor names itself, so its client address is spent first, on this instance alone as a tab's
 * moves are: a new name at each request would have a full budget each time.
 */
export async function tellVisitorMove(
  input: PublicMovesInput,
  address: ClientAddress | null,
  rooms: Rooms = currentRooms(),
): Promise<void> {
  const rate = LIVE_LIMITS.movesPerSecond;
  const spend = (key: string, limit: number) => {
    if (rooms.spend(key, limit, Date.now())) return;
    throw rateLimited("Too many moves", {
      policy: "live-moves",
      limit,
      windowSeconds: 1,
      retryAfterSeconds: 1,
    });
  };
  spend(`a.${addressBudgetKey(address)}`, rate * READERS_AT_ADDRESS);
  const found = await boardOfPublicLink(input.token);
  if (!found) throw roomGone();
  const connection = `v.${input.visitor}`;
  spend(connection, rate);
  rooms.visitorMove(found.boardId, {
    connection,
    pageId: input.pageId,
    cursor: input.cursor,
    drag: null,
  });
}

/**
 * The caller's standing, then its access through the reach it stands with now: a link's scope
 * re-read each heartbeat, so a narrowed one ends its room. Cached per board and reach, so a
 * person's tabs and each of their links read apart. `null` once either is gone.
 */
async function standingAndAccess(
  caller: Caller,
  boardId: string,
  request: LiveRequest,
): Promise<Access | null> {
  const standing = await request.standing();
  if (standing === null) return null;
  const reach = reachOf(caller, standing.scope);
  return currentRooms().accessOnce(boardId, caller.user.id, caller.agent?.linkId ?? null, () =>
    accessOf(caller.grant, reach, { kind: "board", id: boardId }),
  );
}

/**
 * A file of a board's synced folder written or deleted (`boards`' `folderChangedHook`, told by
 * `screens` after its write commits): carried to those boards' rooms on every instance, each of
 * whose listeners may view its board (§6.9).
 */
export function tellFolders(_grant: Grant, change: FolderChange): void {
  const rooms = currentRooms();
  for (const boardId of new Set(change.boardIds))
    rooms.fileChanged(boardId, {
      subject: change.subject,
      path: change.path,
      sha256: change.sha256,
      written: change.written,
    });
}

/** A tab's cursor and drag, and its person's context when it changed: answered at once, sent within a frame. */
export function postMoves(input: LiveMovesInput, rooms: Rooms = currentRooms()): void {
  const now = Date.now();
  const claims = claimsOf(input.key, signingSecrets(), now);
  if (!claims) throw roomGone();
  const rate = LIVE_LIMITS.movesPerSecond;
  if (!rooms.spend(claims.connection, rate, now))
    throw rateLimited("Too many moves", {
      policy: "live-moves",
      limit: rate,
      windowSeconds: 1,
      retryAfterSeconds: 1,
    });
  rooms.move(claims, {
    pageId: input.pageId,
    cursor: input.cursor,
    drag: input.drag,
    ...(input.context
      ? {
          view: input.context.view,
          selection: input.context.selection.slice(0, LIVE_LIMITS.selectionShown),
        }
      : {}),
    ...(input.follows === undefined ? {} : { follows: input.follows }),
    ...(input.plays === undefined ? {} : { plays: input.plays }),
  });
  if (input.context) rooms.keepContext(claims, input.pageId, input.context);
}

/**
 * What a person looks at on their own board, for `agents`' `context` tool: the board and page open,
 * the selection, the part in view, as their freshest open tab last wrote it, from any instance.
 * Takes the caller alone, so a person reads their own and no one else's; `null` once their tabs
 * left, or none refreshed it for three heartbeats.
 */
export async function contextOf(
  caller: Caller,
): Promise<({ boardId: string; pageId: string } & LiveContext) | null> {
  const fresh = (3 * currentRooms().timings.heartbeatMs) / 1000;
  const row = await readContext(caller.grant, caller.user.id, fresh);
  if (!row) return null;
  return { boardId: row.boardId, pageId: row.pageId, selection: row.selection, view: row.view };
}

/**
 * `GET /api/v1/live/context`: the caller's own person's context, and for a link only on a board its
 * scope opens: elsewhere it answers as with no tab open, so a link learns of no board it may not read.
 */
export async function openContext(caller: Caller): Promise<LiveOpenDTO> {
  const context = await contextOf(caller);
  if (!context) return { open: null };
  const access = await accessOf(caller.grant, reachOf(caller), {
    kind: "board",
    id: context.boardId,
  });
  return { open: access === null ? null : context };
}

/** The subjects a board's changes are told by, each placed on a project or a board. */
const PLACED = new Set(["project", "board", "page", "node"]);

/**
 * Filled into `realtime`'s audience: a member whose role opens every project hears all its readers
 * allow; a guest, and a role this build does not know, hears a project's or a board's change only
 * where they have access (BRD-07, PRJ-03, SHR-07), and of any other subject its action and, of the
 * boards it names, those they may open, so a module's new subject names nothing else to a guest
 * until it is placed here.
 */
export async function audienceOf(
  grant: Grant,
  reach: Reach,
  role: string,
  changes: RealtimeChange[] | null,
): Promise<RealtimeChange[] | null | undefined> {
  if (changes === null) return null;
  const known = organizationRoleOf(role);
  if (known !== "unknown" && known !== "guest") return changes;
  const kept: RealtimeChange[] = [];
  for (const change of changes) {
    const { action } = change;
    const subject = subjectOf(action);
    const boards = change.boards && (await openAmong(grant, reach, change.boards, action));
    if (boards?.length === 0) continue;
    // A subject not placed on a project or a board: never the rows it names.
    let ids = PLACED.has(subject) ? change.ids : null;
    // All on boards they may open: their access is not asked twice.
    if (ids && (boards === null || boards.length !== change.boards?.length))
      ids = await reachable(grant, reach, subject, ids, action);
    if (ids?.length !== 0) kept.push({ action, ids, boards });
  }
  return kept.length > 0 ? kept : undefined;
}

/** Of these boards, those the person may open; a deletion is told to who could just before it. */
async function openAmong<B extends { id: string }>(
  grant: Grant,
  reach: Reach,
  boards: readonly B[],
  action: string,
): Promise<B[]> {
  // Its target answers no one since.
  const access = action.endsWith(".archived") ? accessBeforeArchive : accessOf;
  const open: B[] = [];
  for (const board of boards)
    if ((await access(grant, reach, { kind: "board", id: board.id })) !== null) open.push(board);
  return open;
}

async function reachable(
  grant: Grant,
  reach: Reach,
  subject: string,
  ids: string[],
  action: string,
): Promise<string[]> {
  if (subject === "project") {
    const found = await projectAccessesOf(grant, reach, ids);
    return ids.filter((id) => found.get(id)?.seen);
  }
  const boardOf =
    subject === "board"
      ? new Map(ids.map((id) => [id, id]))
      : await boardsHolding(grant, subject === "page" ? "page" : "node", ids);
  const boards = [...new Set(boardOf.values())].map((id) => ({ id }));
  const open = new Set((await openAmong(grant, reach, boards, action)).map((board) => board.id));
  return ids.filter((id) => open.has(boardOf.get(id) ?? ""));
}
