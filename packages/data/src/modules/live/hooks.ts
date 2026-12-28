"use client";

import type {
  LiveDrag,
  LiveEvent,
  LivePerson,
  LivePoint,
  LiveView,
  LiveWritten,
} from "@app/types/modules/live/dto";
import type { LiveContext, LiveMovesInput } from "@app/types/modules/live/inputs";
import { LIVE_LIMITS } from "@app/types/modules/live/limits";
import { SECOND } from "@app/utils/time";
import { useEffect, useMemo, useState } from "react";
import { ApiRequestError } from "../../api-client";
import { sleep } from "../../hooks/sleep";
import { newIdempotencyKey } from "../../idempotency";
import { useOrganizationId } from "../users/hooks";
import { sendMoves, streamRoom, tellPublicMoves, tellPublicPresence } from "./service";

/** Someone else's tab on the board, as last heard. */
export interface LivePeer extends LivePerson {
  pageId: string | null;
  cursor: LivePoint | null;
  drag: LiveDrag | null;
  /** The part of its page the tab shows, as last told; `null` until it tells one. */
  view: LiveView | null;
  /** The person its tab follows, as last told; `null` while it follows no one. */
  follows: string | null;
  /** What its person selected on its page, as last told: drawn in their colour (BRD-08). */
  selection: string[];
  /** The screen before them in the prototype their tab plays (BRD-73); `null` for a tab on the board. */
  plays: string | null;
  heardAt: number;
}

export interface LiveRoomOptions {
  open: (signal: AbortSignal) => AsyncIterable<LiveEvent>;
  send: (moves: LiveMovesInput, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
}

const MAX_WAIT_MS = 30 * SECOND;

/**
 * A board's room as one tab holds it (BRD-08): who else is there, their cursors and drags, and this
 * tab's own sent at most every `LIVE_LIMITS.sendEveryMs`, the latest standing for the rest. The bar
 * reads `people()`, which changes only when someone comes or goes; the canvas hears every move
 * through `onMoves()`, outside React. It reconnects after a cut, as the realtime stream does, and
 * stops for good once the board is gone or its access ended.
 */
export class LiveRoom {
  #peers = new Map<string, LivePeer>();
  #people: readonly LivePeer[] = [];
  #listeners = new Set<() => void>();
  #movers = new Set<(peers: ReadonlyMap<string, LivePeer>) => void>();
  #readers = new Set<(written: LiveWritten) => void>();
  #self: { connection: string; key: string | null; userId: string; heartbeatMs: number } | null =
    null;
  #outgoing: Omit<LiveMovesInput, "key" | "context"> | null = null;
  /** The last move given, which a context sent alone repeats: the others keep its cursor. */
  #last: Omit<LiveMovesInput, "key" | "context"> | null = null;
  #context: LiveContext | null = null;
  /** The last context given, told again to a tab that arrives: it follows a view it was told. */
  #told: { pageId: string; context: LiveContext } | null = null;
  /** Whom this tab follows, and whether the room is still to be told. */
  #follows: string | null = null;
  #followsDue = false;
  /** The page and the screen this tab plays, once it plays the prototype. */
  #plays: { pageId: string; screenId: string } | null = null;
  #sentAt = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #sending = false;
  #attempt: AbortController | null = null;
  readonly #options: LiveRoomOptions;
  readonly #now: () => number;
  #ended: "ACCESS_ENDED" | "GONE" | null = null;

  constructor(options: LiveRoomOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** The others on the board, one entry per tab, the same array until someone comes or goes. */
  people = (): readonly LivePeer[] => this.#people;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Every move heard, for the canvas. */
  onMoves(listener: (peers: ReadonlyMap<string, LivePeer>) => void): () => void {
    this.#movers.add(listener);
    // A page opened while others are there: who does not move is on it all the same.
    if (this.#peers.size > 0) listener(this.#peers);
    return () => this.#movers.delete(listener);
  }

  /** Each screen an agent writes, and what it changed of it (BRD-74). */
  onWritten(listener: (written: LiveWritten) => void): () => void {
    this.#readers.add(listener);
    return () => this.#readers.delete(listener);
  }

  get userId(): string | null {
    return this.#self?.userId ?? null;
  }

  get ended(): "ACCESS_ENDED" | "GONE" | null {
    return this.#ended;
  }

  /** This tab's cursor on `pageId`, and what it drags as it moves; `null` once let go. */
  move(pageId: string, cursor: LivePoint | null, drag: LiveDrag | null): void {
    this.#outgoing = { pageId, cursor, drag };
    this.#last = this.#outgoing;
    this.#schedule();
  }

  /**
   * The person this tab follows, or `null`: told to the room with the next move, and again to a
   * tab that arrives, so two people never lead each other (BRD-44).
   */
  follow(userId: string | null): void {
    if (userId === this.#follows) return;
    this.#follows = userId;
    this.#followsDue = true;
    const pageId = this.#last?.pageId ?? this.#told?.pageId;
    if (!pageId) return;
    this.#outgoing ??= {
      pageId,
      cursor: this.#last?.cursor ?? null,
      drag: this.#last?.drag ?? null,
    };
    this.#schedule();
  }

  /** The screen before this person in the prototype their tab plays (BRD-73): told with each move. */
  play(pageId: string, screenId: string): void {
    this.#plays = { pageId, screenId };
    this.move(pageId, null, null);
  }

  /** What this person looks at, for their own agents: sent with the next move. */
  context(pageId: string, context: LiveContext): void {
    this.#told = { pageId, context };
    this.#context = context;
    this.#outgoing ??= {
      pageId,
      cursor: this.#last?.pageId === pageId ? this.#last.cursor : null,
      drag: this.#last?.pageId === pageId ? this.#last.drag : null,
    };
    this.#schedule();
  }

  /** Runs until `signal` aborts, reconnecting with full jitter up to 30 s. */
  async run(signal: AbortSignal): Promise<void> {
    const wait = this.#options.wait ?? sleep;
    const random = this.#options.random ?? Math.random;
    let n = 0;
    while (!signal.aborted && this.#ended === null) {
      const attempt = new AbortController();
      this.#attempt = attempt;
      const leave = () => attempt.abort();
      signal.addEventListener("abort", leave, { once: true });
      try {
        for await (const event of this.#options.open(attempt.signal)) {
          this.#hear(event);
          if (event.type === "joined") n = 0;
          if (this.#ended) break;
        }
      } catch (error) {
        if (error instanceof ApiRequestError && (error.status === 404 || error.status === 403))
          this.#ended = "GONE";
        if (error instanceof ApiRequestError && (error.status === 401 || error.status === 409))
          this.#ended = "GONE";
      } finally {
        signal.removeEventListener("abort", leave);
        this.#self = null;
        this.#clear();
      }
      if (signal.aborted || this.#ended) break;
      const ceiling = Math.min(MAX_WAIT_MS, SECOND * 2 ** n);
      n++;
      await wait(Math.floor(random() * ceiling), signal);
    }
    if (this.#timer) clearTimeout(this.#timer);
  }

  #hear(event: LiveEvent): void {
    const now = this.#now();
    if (event.type === "joined") {
      this.#self = event;
      // To the others this is another tab: the screen it plays is told anew.
      if (this.#plays) this.#outgoing ??= { pageId: this.#plays.pageId, cursor: null, drag: null };
      // A move made while away is sent once back.
      if (this.#outgoing) this.#schedule();
      return;
    }
    if (event.type === "ended") {
      this.#ended = event.reason;
      return;
    }
    if (event.type === "heartbeat") {
      if (this.#self) this.#self = { ...this.#self, key: event.key };
      this.#expire(now);
      return;
    }
    // A file of the board's synced folder: the folder's, the page reads its board's changes elsewhere,
    // and here what an agent changed of one.
    if (event.type === "changed") {
      if (event.written) for (const read of this.#readers) read(event.written);
      return;
    }
    if (event.type === "left") {
      if (this.#peers.delete(event.connection)) this.#changed(true);
      return;
    }
    if (event.type === "present") {
      if (event.person.userId === this.#self?.userId) return;
      const was = this.#peers.get(event.person.connection);
      const plays = event.plays ?? was?.plays ?? null;
      this.#peers.set(event.person.connection, {
        ...event.person,
        pageId: event.pageId ?? was?.pageId ?? null,
        cursor: was?.cursor ?? null,
        drag: was?.drag ?? null,
        view: was?.view ?? null,
        follows: was?.follows ?? null,
        selection: was?.selection ?? [],
        plays,
        heardAt: now,
      });
      this.#changed(
        !was ||
          was.name !== event.person.name ||
          was.image !== event.person.image ||
          was.plays !== plays,
      );
      // Someone arrived who was told no view of this tab yet: told again, with the next move.
      if (!was && this.#told) this.context(this.#told.pageId, this.#told.context);
      if (!was && this.#follows !== null) this.#followsDue = true;
      return;
    }
    const peer = this.#peers.get(event.connection);
    if (!peer) return;
    const follows = event.follows === undefined ? peer.follows : event.follows;
    const plays = event.plays ?? peer.plays;
    this.#peers.set(event.connection, {
      ...peer,
      pageId: event.pageId,
      cursor: event.cursor,
      drag: event.drag,
      // A page left is no longer in view; a move that names no view keeps the last told.
      view: event.view ?? (peer.pageId === event.pageId ? peer.view : null),
      follows,
      // A page left takes its selection along; a move that says none keeps the last told.
      selection: event.selection ?? (peer.pageId === event.pageId ? peer.selection : []),
      plays,
      heardAt: now,
    });
    // Whom someone follows and what they play are part of who is there: a follow that begins reads the
    // one from the roster, the bar names the other.
    this.#changed(follows !== peer.follows || plays !== peer.plays);
  }

  /** A tab not heard for three heartbeats is gone: its instance stopped without saying so. */
  #expire(now: number): void {
    const after = 3 * (this.#self?.heartbeatMs ?? 10 * SECOND);
    let gone = false;
    for (const [connection, peer] of this.#peers)
      if (now - peer.heardAt > after) {
        this.#peers.delete(connection);
        gone = true;
      }
    if (gone) this.#changed(true);
  }

  #clear(): void {
    if (this.#peers.size === 0) return;
    this.#peers.clear();
    this.#changed(true);
  }

  #changed(roster: boolean): void {
    if (roster) {
      this.#people = [...this.#peers.values()];
      for (const listener of this.#listeners) listener();
    }
    for (const mover of this.#movers) mover(this.#peers);
  }

  #schedule(): void {
    if (this.#timer || this.#sending || !this.#self) return;
    const due = this.#sentAt + LIVE_LIMITS.sendEveryMs - this.#now();
    if (due <= 0) void this.#flush();
    else this.#timer = setTimeout(() => void this.#flush(), due);
  }

  async #flush(): Promise<void> {
    this.#timer = null;
    const self = this.#self;
    const outgoing = this.#outgoing;
    // A room joined without a key (an agent link's) posts nothing.
    if (!self || !outgoing || self.key === null) return;
    this.#outgoing = null;
    const context = this.#context;
    this.#context = null;
    const follows = this.#followsDue ? { follows: this.#follows } : {};
    const plays = this.#plays ? { plays: this.#plays.screenId } : {};
    this.#followsDue = false;
    this.#sending = true;
    this.#sentAt = this.#now();
    try {
      await this.#options.send(
        { key: self.key, ...outgoing, ...(context ? { context } : {}), ...follows, ...plays },
        this.#attempt?.signal ?? new AbortController().signal,
      );
    } catch (error) {
      // The room no longer knows this key: join again; what was to be sent goes with the next move.
      if (error instanceof ApiRequestError && error.status === 404) this.#attempt?.abort();
      this.#context ??= context;
      if ("follows" in follows) this.#followsDue = true;
    } finally {
      this.#sending = false;
    }
    if (this.#outgoing) this.#schedule();
  }
}

/** The room of the board open, held while the page shows it (BRD-08); none for `null`. */
export function useLiveRoom(boardId: string | null): LiveRoom | null {
  const organizationId = useOrganizationId();
  const [room, setRoom] = useState<LiveRoom | null>(null);
  useEffect(() => {
    if (!organizationId || !boardId) return;
    const left = new AbortController();
    const next = new LiveRoom({
      open: (signal) => streamRoom(boardId, { signal, organization: organizationId }),
      send: (moves, signal) => sendMoves(moves, { signal }),
    });
    setRoom(next);
    void next.run(left.signal);
    return () => {
      left.abort();
      setRoom(null);
    };
  }, [boardId, organizationId]);
  return room;
}

/** Who plays a prototype, as its player tells the screen before them; `null` until the link is held. */
export type PlayLink = { play(screenId: string): void } | null;

/** BRD-73: a member who plays a board's prototype is on that board, as a tab that has it open is. */
export function usePlayPresence(boardId: string, pageId: string): PlayLink {
  const room = useLiveRoom(boardId);
  return useMemo(() => room && { play: (screenId) => room.play(pageId, screenId) }, [room, pageId]);
}

/**
 * A public link's reader as the engine links them to the board's room (BRD-08): their cursor sent at
 * a tab's pace, nothing heard back.
 */
export interface VisitorLink {
  onMoves(): () => void;
  move(pageId: string, cursor: LivePoint | null): void;
  context(): void;
  /** The screen before them in the prototype (BRD-73), said as it changes. */
  play(screenId: string): void;
}

/**
 * BRD-41: while the page of a public link is open, those on the board are told a visitor reads
 * it: said as it opens, every `LIVE_LIMITS.visitEveryMs`, and once more as it closes; BRD-08: and
 * where their cursor stands, through the link it answers. The reader's tab is named by a value its
 * browser makes, kept nowhere; a word that does not go through is not said again: the next one
 * stands for it. BRD-73: who plays the prototype, by that link or a published one's address, says
 * the screen before them alike.
 */
export function usePublicPresence(token: string): VisitorLink | null {
  const [link, setLink] = useState<VisitorLink | null>(null);
  useEffect(() => {
    // The runtime's own random value, its letters and digits alone: a key comes quoted and dashed.
    const visitor = newIdempotencyKey().replace(/[^A-Za-z0-9]/g, "");
    let plays: string | null = null;
    // Kept past the page: a tab closed says so too.
    const say = (leaving: boolean) =>
      void tellPublicPresence(
        { token, visitor, ...(leaving ? { leaving } : plays ? { plays } : {}) },
        { keepalive: leaving },
      ).catch(() => {});
    say(false);
    const timer = setInterval(() => say(false), LIVE_LIMITS.visitEveryMs);
    const hidden = () => say(true);
    // Back by the browser's own way, the page is the one that was left.
    const shown = (event: PageTransitionEvent) => event.persisted && say(false);
    window.addEventListener("pagehide", hidden);
    window.addEventListener("pageshow", shown);
    // Screens gone through faster than that are told by the last one.
    let playedAt = Number.NEGATIVE_INFINITY;
    let playing: ReturnType<typeof setTimeout> | null = null;
    const sayPlays = () => {
      playing = null;
      playedAt = performance.now();
      say(false);
    };
    // The last cursor, sent at most every `LIVE_LIMITS.sendEveryMs`: the one waiting stands for those before.
    let waiting: { pageId: string; cursor: LivePoint | null } | null = null;
    let paced: ReturnType<typeof setTimeout> | null = null;
    const send = () => {
      paced = null;
      if (!waiting) return;
      const { pageId, cursor } = waiting;
      waiting = null;
      void tellPublicMoves({ token, visitor, pageId, cursor }).catch(() => {});
      paced = setTimeout(send, LIVE_LIMITS.sendEveryMs);
    };
    setLink({
      onMoves: () => () => {},
      move: (pageId, cursor) => {
        waiting = { pageId, cursor };
        if (!paced) send();
      },
      context: () => {},
      play: (screenId) => {
        if (screenId === plays) return;
        plays = screenId;
        const due = playedAt + LIVE_LIMITS.playEveryMs - performance.now();
        if (due <= 0) sayPlays();
        else playing ??= setTimeout(sayPlays, due);
      },
    });
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", hidden);
      window.removeEventListener("pageshow", shown);
      if (playing) clearTimeout(playing);
      if (paced) clearTimeout(paced);
      setLink(null);
      say(true);
    };
  }, [token]);
  return link;
}
