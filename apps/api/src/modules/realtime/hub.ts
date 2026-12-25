import { randomBytes } from "node:crypto";
import { MINUTE, SECOND } from "@app/utils/time";
import { addressBudgetKey, type ClientAddress } from "../../common/client-ip";
import { AppError, rateLimited } from "../../common/errors";
import { outsideAnyWork } from "../../common/log-context";
import { log } from "../../common/logger";
import { reportError } from "../../common/observability";
import type { Listener } from "../../db/client";
import { notifyPing, openListenerConnection } from "./queries";

/*
 * One listening connection per process, proved alive by its own pings.
 * Streams listen on it directly: postgres.js counts a channel's listeners
 * and unlistens at the last one.
 */

/** Tests shorten these with `setRealtimeTimings()`. */
export interface RealtimeTimings {
  /** Each heartbeat re-checks the caller's standing. */
  heartbeatMs: number;
  pingEveryMs: number;
  /** A ping not heard within this marks the listener down. */
  pingWithinMs: number;
  /** Jittered by a fifth, so clients do not all reconnect at once. */
  lifetimeMs: number;
}

export const DEFAULT_TIMINGS: RealtimeTimings = {
  heartbeatMs: 25 * SECOND,
  pingEveryMs: 15 * SECOND,
  pingWithinMs: 5 * SECOND,
  lifetimeMs: 15 * MINUTE,
};

/** Under HTTP/1.1's six connections per host, so a browser keeps one free. */
export const STREAMS_PER_PERSON = 5;
export const STREAMS_PER_PROCESS = 2000;
/**
 * Room for an office of forty behind one address, and a tenth of the
 * process. Without it, one host's many accounts could fill the process.
 */
export const STREAMS_PER_ADDRESS = 200;
const PERSON_RETRY_SECONDS = 30;

export interface HubStream {
  readonly userId: string;
  readonly address: ClientAddress | null;
  /**
   * A stream a page opens beside the organization's (a board's room): counted against its address
   * and the process, never against its person's five, which its own module bounds.
   */
  readonly companion?: true;
  end(): void;
}

/** A random `Retry-After` of 5 to 30 s spreads the reconnects. */
function unavailable(message: string): AppError {
  const seconds = 5 + Math.floor(Math.random() * 26);
  return new AppError(message, "SERVICE_UNAVAILABLE", {
    headers: { "Retry-After": String(seconds) },
  });
}

export class Hub {
  readonly timings: RealtimeTimings;
  private listener: Listener | null = null;
  private opening: Promise<Listener> | null = null;
  private down = false;
  private closing = false;
  private readonly streams = new Set<HubStream>();
  private readonly pingChannel = `rt_ping_${randomBytes(8).toString("hex")}`;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  /** Its timer starts only once the send returns. */
  private awaited: { nonce: string; timer: ReturnType<typeof setTimeout> | null } | null = null;

  constructor(timings: RealtimeTimings) {
    this.timings = timings;
  }

  /** 503 for the process's own limits, 429 for a person's or an address's. */
  async admit(stream: HubStream): Promise<Listener> {
    if (this.closing) throw unavailable("The server is stopping");
    if (this.down) throw unavailable("Realtime is unavailable on this server");
    if (this.streams.size >= STREAMS_PER_PROCESS)
      throw unavailable("This server holds its most streams");
    // An unknown address is not counted, or every such caller would share one bound.
    const from = stream.address === null ? null : addressBudgetKey(stream.address);
    let own = 0;
    let fromAddress = 0;
    for (const open of this.streams) {
      if (!stream.companion && !open.companion && open.userId === stream.userId) own++;
      if (from !== null && open.address !== null && addressBudgetKey(open.address) === from)
        fromAddress++;
    }
    for (const [held, limit] of [
      [own, STREAMS_PER_PERSON],
      [fromAddress, STREAMS_PER_ADDRESS],
    ] as const)
      if (held >= limit)
        throw rateLimited("Too many open streams", {
          policy: "streams",
          limit,
          windowSeconds: PERSON_RETRY_SECONDS,
          retryAfterSeconds: PERSON_RETRY_SECONDS,
        });
    this.streams.add(stream);
    try {
      return await this.connection();
    } catch (error) {
      this.streams.delete(stream);
      // Stopping while the listener opened is not a fault.
      if (this.closing) throw unavailable("The server is stopping");
      reportError("the realtime listener could not be opened", error);
      throw unavailable("Realtime is unavailable on this server");
    }
  }

  release(stream: HubStream): void {
    this.streams.delete(stream);
  }

  async close(): Promise<void> {
    this.closing = true;
    this.stopPinging();
    this.endStreams();
    const listener = this.listener;
    this.listener = null;
    await listener?.end();
  }

  private async connection(): Promise<Listener> {
    if (this.listener) return this.listener;
    // Opened outside the first stream's request, since it outlives that request.
    this.opening ??= outsideAnyWork(() => this.open()).finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async open(): Promise<Listener> {
    const listener = openListenerConnection();
    // A second listen means postgres.js reconnected: announcements were lost
    // meanwhile, and its re-made listeners would outlive `unlisten()`. So the
    // connection is replaced and every stream ends.
    let listened = 0;
    try {
      await listener.listen(
        this.pingChannel,
        (nonce) => this.heard(nonce),
        () => {
          if (++listened > 1 && this.listener === listener) void this.unheard();
        },
      );
      // A hub closed meanwhile must keep no listener and no timer.
      if (this.closing) throw new Error("the hub closed while its listener was opening");
    } catch (error) {
      // Otherwise its connection would leak.
      await listener.end().catch(() => undefined);
      throw error;
    }
    this.listener = listener;
    this.startPinging();
    return listener;
  }

  private startPinging(): void {
    if (this.pingTimer) return;
    this.pingTimer = setInterval(() => void this.ping(), this.timings.pingEveryMs);
    this.pingTimer.unref?.();
  }

  private stopPinging(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.awaited?.timer) clearTimeout(this.awaited.timer);
    this.awaited = null;
  }

  /**
   * The wait starts only once the send returns, so a saturated pool is never
   * read as a dead listener. No ping goes while a listener is still opening,
   * or its lost ping would kill the new listener in a loop.
   */
  private async ping(): Promise<void> {
    if (this.awaited || this.closing) return;
    if (!this.listener) {
      if (this.down && !this.opening) void this.reopen();
      return;
    }
    const nonce = randomBytes(8).toString("hex");
    // Set before the send: a ping can be heard before its send returns.
    const awaited: { nonce: string; timer: ReturnType<typeof setTimeout> | null } = {
      nonce,
      timer: null,
    };
    this.awaited = awaited;
    try {
      await notifyPing(this.pingChannel, nonce);
    } catch {
      if (this.awaited === awaited) this.awaited = null;
      return;
    }
    if (this.awaited !== awaited || this.closing) return;
    awaited.timer = setTimeout(() => void this.unheard(), this.timings.pingWithinMs);
    awaited.timer.unref?.();
  }

  private heard(nonce: string): void {
    if (this.awaited?.nonce !== nonce) return;
    if (this.awaited.timer) clearTimeout(this.awaited.timer);
    this.awaited = null;
    if (this.down) {
      this.down = false;
      log.info("the realtime listener answers again");
    }
  }

  /** Streams end and new ones get 503 until a ping is heard on the replacement connection. */
  private async unheard(): Promise<void> {
    if (this.awaited?.timer) clearTimeout(this.awaited.timer);
    this.awaited = null;
    if (this.closing) return;
    if (!this.down) log.error("the realtime listener missed its ping: streams end");
    this.down = true;
    this.endStreams();
    const old = this.listener;
    this.listener = null;
    await old?.end().catch(() => undefined);
    await this.reopen();
  }

  /** On failure, the next ping's turn tries again. */
  private async reopen(): Promise<void> {
    try {
      await this.connection();
    } catch (error) {
      if (!this.closing) reportError("the realtime listener could not be opened again", error);
    }
  }

  private endStreams(): void {
    for (const stream of [...this.streams]) stream.end();
    this.streams.clear();
  }
}

let hub: Hub | null = null;
let timings = DEFAULT_TIMINGS;

export function currentHub(): Hub {
  hub ??= new Hub(timings);
  return hub;
}

export async function closeRealtime(): Promise<void> {
  await currentHub().close();
}

/** For the tests. The next stream opens a new hub with these timings. */
export async function setRealtimeTimings(next: Partial<RealtimeTimings> = {}): Promise<void> {
  const previous = hub;
  hub = null;
  timings = { ...DEFAULT_TIMINGS, ...next };
  await previous?.close();
}
