import type {
  LiveChangedSubject,
  LiveDrag,
  LiveEvent,
  LivePerson,
  LivePoint,
  LiveView,
  LiveWritten,
} from "@app/types/modules/live/dto";
import type { LiveContext } from "@app/types/modules/live/inputs";
import { SECOND } from "@app/utils/time";
import { outsideAnyWork } from "../../common/log-context";
import { reportError } from "../../common/observability";
import type { Listener } from "../../db/client";
import { boundedImage, boundedName } from "../auth";
import type { RoomClaims } from "./key";
import { boardChannel, notifyBoard, writeContext } from "./queries";

/*
 * The boards' rooms of this process. Every move, arrival and leaving goes through Postgres'
 * `NOTIFY` on its board's channel, which every instance holding a tab of the board listens to,
 * this one included: one path, whether the board's people sit on one instance or several.
 * Moves are gathered per board for a frame, the latest of each tab kept, then sent as one notify.
 */

/** Tests shorten these with `setLiveTimings()`. */
export interface LiveTimings {
  /** Each heartbeat re-checks the person's access and says the tab is still there. */
  heartbeatMs: number;
  /** How long a board's moves are gathered before one notify carries them all. */
  frameMs: number;
}

export const DEFAULT_LIVE_TIMINGS: LiveTimings = { heartbeatMs: 10 * SECOND, frameMs: 16 };

/** A tab's context is written at most this often. */
const CONTEXT_EVERY_MS = 1000;
/** Under Postgres' 8000 bytes for a notify's payload. */
const PAYLOAD_BOUND_BYTES = 7000;
/** A tab reading slower than its room speaks is let go: it reconnects and reads the page again. */
const PENDING_BOUND = 2000;

export interface Connection {
  readonly id: string;
  /** An agent link's room: a listener, announced to no one, counted apart from its person's tabs. */
  readonly agentLinkId: string | null;
  readonly boardId: string;
  readonly organizationId: string;
  readonly person: LivePerson;
  /** The hub's connection it listens on. */
  readonly listener: Listener;
  pageId: string | null;
  /** The screen its tab plays, as its last move said (BRD-73). */
  plays?: string | undefined;
  push(event: LiveEvent): void;
  end(): void;
}

interface Move {
  connection: string;
  pageId: string;
  cursor: LivePoint | null;
  drag: LiveDrag | null;
  /** The part of the page the tab shows, with the move that changed it. */
  view?: LiveView;
  /** The person the tab follows, with the move that changed it. */
  follows?: string | null;
  /** What its person selected, with the move that changed it. */
  selection?: string[];
  /** The screen the tab plays (BRD-73). */
  plays?: string;
}

interface Present {
  person: LivePerson;
  pageId: string | null;
  plays?: string | undefined;
}

/** A file of the board's synced folder written or deleted. */
interface FileChanged {
  subject: LiveChangedSubject;
  path: string;
  sha256: string | null;
  written?: LiveWritten | undefined;
}

/** One item of a notify: a move, a presence, a leaving, a call for presences, a file changed. */
type Item = ["m", Move] | ["p", Present] | ["l", string] | ["h", 1] | ["c", FileChanged];

/** A tab's context waiting for its next write: at most one a second per tab. */
interface PendingContext {
  claims: RoomClaims;
  pageId: string;
  context: LiveContext;
}

/** A listen that failed is tried again this long after, while the board holds a tab here. */
const LISTEN_RETRY_MS = 1000;

interface Gathering {
  moves: Map<string, Move>;
  present: Map<string, Present>;
  others: Item[];
  timer: ReturnType<typeof setTimeout> | null;
}

const bytes = (text: string) => new TextEncoder().encode(text).length;

/**
 * A tab's person as its room carries them, bounded by sign-in's own rule (`boundedName`,
 * `boundedImage`) again: a row written before that rule, or an image the profile form takes that
 * JSON escapes, would make a present past a notify's 8000 bytes, never heard.
 */
export function roomPerson(
  connection: string,
  user: { id: string; name: string; image?: string | null },
): LivePerson {
  return {
    connection,
    userId: user.id,
    name: boundedName(user.name),
    image: boundedImage(user.image),
  };
}

/** Items packed into as few payloads as the bound allows, each a JSON array. */
export function packed(items: readonly Item[]): string[] {
  const payloads: string[] = [];
  let current: string[] = [];
  let size = 2;
  for (const item of items) {
    const text = JSON.stringify(item);
    const length = bytes(text) + 1;
    if (current.length > 0 && size + length > PAYLOAD_BOUND_BYTES) {
      payloads.push(`[${current.join(",")}]`);
      current = [];
      size = 2;
    }
    current.push(text);
    size += length;
  }
  if (current.length > 0) payloads.push(`[${current.join(",")}]`);
  return payloads;
}

export class Rooms {
  timings: LiveTimings;
  private readonly connections = new Set<Connection>();
  /** Each tab's moves left this second on this instance, refilled as time passes. */
  private readonly budgets = new Map<string, { tokens: number; at: number }>();
  private budgetsSweptAt = 0;
  private readonly byBoard = new Map<string, Set<Connection>>();
  private readonly listening = new Map<
    string,
    {
      count: number;
      listener: Listener;
      subscription: Promise<{ unlisten: () => Promise<void> } | null>;
    }
  >();
  private readonly gathering = new Map<string, Gathering>();
  /** Per board, so a board's notifies leave in the order they were gathered. */
  private readonly sending = new Map<string, Promise<void>>();
  /** Each tab's last context write, and the one waiting for its second to pass. */
  private readonly contextWrites = new Map<
    string,
    { at: number; pending: PendingContext | null; timer: ReturnType<typeof setTimeout> | null }
  >();
  /** A person's access to a board, read once a heartbeat however many tabs they hold. */
  private readonly accesses = new Map<string, { at: number; answer: Promise<unknown> }>();

  constructor(timings: LiveTimings) {
    this.timings = timings;
  }

  /**
   * The rooms a person holds open on this instance: their tabs', or all their links' together, a
   * count apart from their tabs'.
   */
  heldBy(userId: string, kind: "tabs" | "agents"): number {
    let held = 0;
    for (const connection of this.connections)
      if (
        connection.person.userId === userId &&
        (connection.agentLinkId === null) === (kind === "tabs")
      )
        held++;
    return held;
  }

  /** Whether a tab may post one move more now: `movesPerSecond` a second, a burst as large. */
  spend(connection: string, rate: number, now: number): boolean {
    const budget = this.budgets.get(connection) ?? { tokens: rate, at: now };
    budget.tokens = Math.min(rate, budget.tokens + ((now - budget.at) / 1000) * rate);
    budget.at = now;
    this.budgets.set(connection, budget);
    // A tab silent for a minute is forgotten: its next move starts a full budget again. Looked for
    // once in a while, never at each move of thousands.
    if (this.budgets.size > 1000 && now - this.budgetsSweptAt > 10_000) {
      this.budgetsSweptAt = now;
      for (const [id, held] of this.budgets) if (now - held.at > 60_000) this.budgets.delete(id);
    }
    if (budget.tokens < 1) return false;
    budget.tokens -= 1;
    return true;
  }

  /**
   * `read()` at most once a heartbeat per board and reach: a tab's beat shares the last answer of
   * its person's tabs, a link's room of its link's, so neither's narrowing reaches the other.
   */
  accessOnce<T>(
    boardId: string,
    userId: string,
    linkId: string | null,
    read: () => Promise<T>,
  ): Promise<T> {
    const key = accessKey(boardId, userId, linkId);
    const now = Date.now();
    const held = this.accesses.get(key);
    if (held && now - held.at < this.timings.heartbeatMs / 2) return held.answer as Promise<T>;
    const answer = read();
    this.accesses.set(key, { at: now, answer });
    // A failed read is not kept: the next beat asks again.
    answer.catch(() => {
      if (this.accesses.get(key)?.answer === answer) this.accesses.delete(key);
    });
    return answer;
  }

  /** The tab joins its board's room: it listens first, so it hears the presences its call brings. */
  async join(connection: Connection): Promise<void> {
    this.connections.add(connection);
    let room = this.byBoard.get(connection.boardId);
    if (!room) {
      room = new Set();
      this.byBoard.set(connection.boardId, room);
    }
    room.add(connection);
    await this.listen(connection.boardId, connection.listener);
    // A link's room listens alone: the others never hear it arrive.
    if (connection.agentLinkId !== null) return;
    this.gather(connection.boardId, ["p", { person: connection.person, pageId: null }]);
    this.gather(connection.boardId, ["h", 1]);
  }

  leave(connection: Connection): void {
    if (!this.connections.delete(connection)) return;
    this.budgets.delete(connection.id);
    const writes = this.contextWrites.get(connection.id);
    if (writes?.timer) clearTimeout(writes.timer);
    this.contextWrites.delete(connection.id);
    const same = (c: Connection) =>
      c.boardId === connection.boardId &&
      c.person.userId === connection.person.userId &&
      c.agentLinkId === connection.agentLinkId;
    if (![...this.connections].some(same))
      this.accesses.delete(
        accessKey(connection.boardId, connection.person.userId, connection.agentLinkId),
      );
    const room = this.byBoard.get(connection.boardId);
    room?.delete(connection);
    if (room?.size === 0) this.byBoard.delete(connection.boardId);
    if (connection.agentLinkId === null) this.gather(connection.boardId, ["l", connection.id]);
    void this.unlisten(connection.boardId, connection.listener);
  }

  /**
   * BRD-41: someone reading the board by its public link, told to those on it as a tab's presence
   * is, and as left once they say so. No room is held for them: unheard for three heartbeats, each
   * tab lets them go by itself. Who plays its prototype is told with the screen before them (BRD-73).
   */
  visitor(boardId: string, present: Present, leaving: boolean): void {
    this.gather(boardId, leaving ? ["l", present.person.connection] : ["p", present]);
  }

  /** A visitor's cursor (BRD-08), told as a tab's move is: no room holds the visitor's tab. */
  visitorMove(boardId: string, move: Move): void {
    this.gather(boardId, ["m", move]);
  }

  /** A tab's move, whichever instance holds its room: that one learns its page from it. */
  move(claims: RoomClaims, move: Omit<Move, "connection">): void {
    this.gather(claims.boardId, ["m", { connection: claims.connection, ...move }]);
  }

  /**
   * A tab's context, written to `live_context` at most once a second, the latest standing for the
   * rest, so any instance reads it (`contextOf`).
   */
  keepContext(claims: RoomClaims, pageId: string, context: LiveContext): void {
    const now = Date.now();
    const writes = this.contextWrites.get(claims.connection) ?? {
      at: 0,
      pending: null,
      timer: null,
    };
    this.contextWrites.set(claims.connection, writes);
    writes.pending = { claims, pageId, context };
    if (writes.timer) return;
    const due = writes.at + CONTEXT_EVERY_MS - now;
    const write = () => {
      writes.timer = null;
      const next = writes.pending;
      writes.pending = null;
      if (!next) return;
      writes.at = Date.now();
      void writeContext(next.claims.organizationId, {
        connection: next.claims.connection,
        userId: next.claims.userId,
        boardId: next.claims.boardId,
        pageId: next.pageId,
        selection: next.context.selection,
        view: next.context.view,
      }).catch((error: unknown) => reportError("a person's context could not be kept", error));
    };
    if (due <= 0) write();
    else writes.timer = setTimeout(write, due);
    // A tab silent for a minute is forgotten here.
    if (this.contextWrites.size > 1000)
      for (const [id, held] of this.contextWrites)
        if (!held.timer && now - held.at > 60_000) this.contextWrites.delete(id);
  }

  /** A file of the board's synced folder changed, told to its room on every instance. */
  fileChanged(boardId: string, change: FileChanged): void {
    this.gather(boardId, ["c", change]);
  }

  /** Says again that the tab is there, for a room that lost it (an instance stopped) or a late joiner. */
  stillHere(connection: Connection): void {
    if (connection.agentLinkId !== null) return;
    this.gather(connection.boardId, [
      "p",
      { person: connection.person, pageId: connection.pageId, plays: connection.plays },
    ]);
  }

  /**
   * Sends what is gathered without waiting for its frame, and answers once all of it has left. A
   * context waiting for its second is dropped: its tab says it again on another instance.
   */
  async settle(): Promise<void> {
    for (const writes of this.contextWrites.values()) if (writes.timer) clearTimeout(writes.timer);
    this.contextWrites.clear();
    for (const [boardId, { timer }] of [...this.gathering]) {
      if (timer) clearTimeout(timer);
      this.flush(boardId);
    }
    await Promise.all(this.sending.values());
  }

  private gather(boardId: string, item: Item): void {
    let gathering = this.gathering.get(boardId);
    if (!gathering) {
      gathering = { moves: new Map(), present: new Map(), others: [], timer: null };
      this.gathering.set(boardId, gathering);
    }
    // A tab's latest move and presence of the frame stand for all of it.
    // The view told within the frame is kept by a later move of the page that names none.
    if (item[0] === "m") {
      const was = gathering.moves.get(item[1].connection);
      const move = { ...item[1] };
      if (was?.view && !move.view && was.pageId === move.pageId) move.view = was.view;
      if (was?.follows !== undefined && move.follows === undefined) move.follows = was.follows;
      gathering.moves.set(move.connection, move);
    } else if (item[0] === "p") gathering.present.set(item[1].person.connection, item[1]);
    else gathering.others.push(item);
    // Outside the caller's work: a frame sent from a request's transaction, committed or not by
    // then, would notify on a connection no longer its own (a file changed is told after a commit).
    gathering.timer ??= outsideAnyWork(() =>
      setTimeout(() => this.flush(boardId), this.timings.frameMs),
    );
  }

  private flush(boardId: string): void {
    const gathering = this.gathering.get(boardId);
    if (!gathering) return;
    this.gathering.delete(boardId);
    // Presences first, so a move's tab is known before it is drawn; leavings last.
    const items: Item[] = [
      ...[...gathering.present.values()].map((present): Item => ["p", present]),
      ...[...gathering.moves.values()].map((move): Item => ["m", move]),
      ...gathering.others,
    ];
    const previous = this.sending.get(boardId) ?? Promise.resolve();
    const next = previous.then(async () => {
      for (const payload of packed(items))
        await notifyBoard(boardId, payload).catch((error: unknown) =>
          reportError("a board's moves could not be sent", error),
        );
    });
    this.sending.set(boardId, next);
    void next.finally(() => {
      if (this.sending.get(boardId) === next) this.sending.delete(boardId);
    });
  }

  private async listen(boardId: string, listener: Listener): Promise<void> {
    const held = this.listening.get(boardId);
    // A listener the hub replaced since heard nothing more: the room listens again on the new one.
    if (held && held.listener === listener) {
      held.count++;
      await held.subscription;
      return;
    }
    const subscription = this.subscribe(boardId, listener);
    this.listening.set(boardId, { count: 1, listener, subscription });
    await subscription;
  }

  /**
   * Listens on the board's channel, outside the first tab's request since it outlives it. A listen
   * that fails is tried again each second while a tab of the board stays here: a room is never
   * left deaf.
   */
  private async subscribe(
    boardId: string,
    listener: Listener,
  ): Promise<{ unlisten: () => Promise<void> } | null> {
    for (;;) {
      try {
        return await outsideAnyWork(() =>
          listener.listen(
            boardChannel(boardId),
            (payload) => this.heard(boardId, payload),
            // A listener heard again after a cut is replaced by the hub, which ends every tab first.
            () => {},
          ),
        );
      } catch (error) {
        reportError("a board's room could not listen", error);
      }
      await new Promise((resolve) => setTimeout(resolve, LISTEN_RETRY_MS));
      const held = this.listening.get(boardId);
      if (!held || held.listener !== listener || held.count === 0) return null;
    }
  }

  private async unlisten(boardId: string, listener: Listener): Promise<void> {
    const held = this.listening.get(boardId);
    if (!held || held.listener !== listener) return;
    held.count--;
    if (held.count > 0) return;
    this.listening.delete(boardId);
    const subscription = await held.subscription;
    await subscription?.unlisten().catch(() => undefined);
  }

  private heard(boardId: string, payload: string): void {
    let items: Item[];
    try {
      items = JSON.parse(payload) as Item[];
    } catch {
      return;
    }
    const room = this.byBoard.get(boardId) ?? new Set<Connection>();
    const others = (connection: string) => [...room].filter((c) => c.id !== connection);
    for (const [kind, item] of items) {
      if (kind === "p")
        for (const c of others(item.person.connection)) c.push({ type: "present", ...item });
      else if (kind === "m") {
        for (const c of room)
          if (c.id === item.connection) {
            c.pageId = item.pageId;
            c.plays = item.plays;
          }
        for (const c of others(item.connection)) c.push({ type: "moved", ...item });
      } else if (kind === "l")
        for (const c of others(item)) c.push({ type: "left", connection: item });
      else if (kind === "h") for (const c of room) this.stillHere(c);
      else if (kind === "c") for (const c of room) c.push({ type: "changed", ...item });
    }
  }
}

/** Whose cached access: a person's tabs share one, each link of theirs its own. */
function accessKey(boardId: string, userId: string, linkId: string | null): string {
  return `${boardId}:${userId}:${linkId ?? "person"}`;
}

/** Where a tab's events wait to be read. Past its bound, the tab is let go. */
export function pendingQueue(onOverflow: () => void) {
  const pending: LiveEvent[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  return {
    push(event: LiveEvent) {
      if (ended) return;
      if (pending.length >= PENDING_BOUND) {
        onOverflow();
        return;
      }
      pending.push(event);
      wake?.();
    },
    end() {
      ended = true;
      wake?.();
    },
    get ended() {
      return ended;
    },
    async next(): Promise<LiveEvent | null> {
      while (pending.length === 0 && !ended)
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      wake = null;
      if (ended) return null;
      return pending.shift() ?? null;
    },
  };
}

let rooms: Rooms | null = null;
let timings = DEFAULT_LIVE_TIMINGS;

export function currentRooms(): Rooms {
  rooms ??= new Rooms(timings);
  return rooms;
}

/** Before the database closes: the tabs a stop ended are said to have left, not lost with their frame. */
export async function settleRooms(): Promise<void> {
  await rooms?.settle();
}

/** For the tests. The next room opens with these timings. */
export async function setLiveTimings(next: Partial<LiveTimings> = {}): Promise<void> {
  timings = { ...DEFAULT_LIVE_TIMINGS, ...next };
  if (rooms) rooms.timings = timings;
}
