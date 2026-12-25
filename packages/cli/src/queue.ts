import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { FileKind } from "./folder.ts";
import { gathered } from "./pace.ts";

/**
 * The sends of the folder's files: one entry per path, the
 * newest version replacing an older one; journaled before each send, so a CLI killed mid-queue
 * replays each version under its own key and the API writes it once.
 */

export interface Entry {
  path: string;
  kind: FileKind;
  sha256: string;
  /** Raised each time a new content of the path is queued: A, B, A is three writes. */
  generation: number;
  key: string;
  /** The order of the path's first change still queued. */
  order: number;
}

export type Outcome =
  | { kind: "sent" }
  /** A 429: the link's budget, so the whole queue waits. */
  | { kind: "budget"; seconds: number }
  /** A network fault or a 5xx: the same key, later. */
  | { kind: "retry" }
  /** A 404, 413 or 422: not retried until the file changes, or, out of the scope, until a join. */
  | { kind: "refused"; reason: string; scope?: boolean }
  /** A 401 or 403: nothing more can be sent. */
  | { kind: "stop"; error: Error };

export interface QueueOptions {
  journal: string;
  /** `linkKeyOf()` of the link: two links writing one path never share a key. */
  link: string;
  send: (entry: Entry) => Promise<Outcome>;
  wait?: (ms: number) => Promise<void>;
  concurrency?: number;
  onSent?: (entry: Entry) => void | Promise<void>;
  /** `scope`: refused as outside what the link opens, so worth sending again once it opens more. */
  onRefused?: (entry: Entry, reason: string, scope: boolean) => void | Promise<void>;
  /** What stopped the queue with no outcome to say it, as a journal the disk has no room for. */
  onFault?: (error: unknown) => void;
}

interface Journal {
  generations: Record<string, number>;
  order: number;
  entries: Entry[];
}

/** The hex of `sha256(link, path, generation, content's sha256)`. */
export function idempotencyKey(
  link: string,
  path: string,
  generation: number,
  sha256: string,
): string {
  return createHash("sha256")
    .update(JSON.stringify([link, path, generation, sha256]))
    .digest("hex");
}

/** The sheet, the parts and the assets a screen links come before the screens. */
const RANK: Record<FileKind, number> = { variables: 0, part: 1, asset: 2, screen: 3 };

const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 60_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class SendQueue {
  private readonly options: QueueOptions;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly concurrency: number;
  private pending = new Map<string, Entry>();
  private flying = new Map<string, Entry>();
  private generations: Record<string, number> = {};
  private order = 0;
  private paused: Promise<void> | null = null;
  private stopped: Error | null = null;
  private waiters: { resolve: () => void; reject: (error: Error) => void }[] = [];
  /** The queue as it stood when stopped: what waits then is sent by the next run. */
  private left: string | null = null;
  private readonly save: () => Promise<void>;

  private constructor(options: QueueOptions) {
    this.options = options;
    this.save = gathered(async () => {
      await mkdir(dirname(options.journal), { recursive: true });
      const next = `${options.journal}.tmp`;
      await writeFile(next, this.left ?? this.journal());
      await rename(next, options.journal);
    });
    this.wait = options.wait ?? sleep;
    this.concurrency = options.concurrency ?? 4;
  }

  /** The queue, with what its journal still held, already resent. */
  static async open(options: QueueOptions): Promise<SendQueue> {
    const queue = new SendQueue(options);
    try {
      const journal = JSON.parse(await readFile(options.journal, "utf8")) as Journal;
      queue.generations = journal.generations;
      queue.order = journal.order;
      for (const entry of journal.entries) queue.pending.set(entry.path, entry);
    } catch {
      // No journal yet: an empty queue.
    }
    queue.pump();
    return queue;
  }

  has(path: string): boolean {
    return this.pending.has(path) || this.flying.has(path);
  }

  /** The SHA-256 of the path's version being sent, if one is. */
  inFlight(path: string): string | undefined {
    return this.flying.get(path)?.sha256;
  }

  /** Queues a version of a path; one already queued or in flight with that content is not queued again. */
  async add(path: string, kind: FileKind, sha256: string): Promise<void> {
    if (this.stopped) return;
    const queued = this.pending.get(path);
    if (queued?.sha256 === sha256) return;
    if (!queued && this.flying.get(path)?.sha256 === sha256) return;
    const generation = (this.generations[path] ?? 0) + 1;
    this.generations[path] = generation;
    const order = queued?.order ?? this.order++;
    const key = idempotencyKey(this.options.link, path, generation, sha256);
    this.pending.set(path, { path, kind, sha256, generation, key, order });
    await this.save();
    this.pump();
  }

  /** Forgets the version of a path still queued: the server's won. One in flight finishes. */
  async drop(path: string): Promise<void> {
    if (!this.pending.delete(path)) return;
    await this.save();
    this.settle();
  }

  /** Resolves once nothing is queued nor in flight; rejects with the error that stopped it. */
  idle(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.settle();
    });
  }

  stop(error: Error): void {
    if (this.stopped) return;
    this.left = this.journal();
    this.stopped = error;
    this.pending.clear();
    this.settle();
  }

  private settle(): void {
    if (this.stopped) {
      const error = this.stopped;
      for (const waiter of this.waiters.splice(0)) waiter.reject(error);
      return;
    }
    if (this.pending.size > 0 || this.flying.size > 0) return;
    for (const waiter of this.waiters.splice(0)) waiter.resolve();
  }

  private journal(): string {
    const journal: Journal = {
      generations: this.generations,
      order: this.order,
      entries: [...this.flying.values(), ...this.pending.values()],
    };
    return JSON.stringify(journal);
  }

  private next(): Entry | null {
    let best: Entry | null = null;
    for (const entry of this.pending.values()) {
      if (this.flying.has(entry.path)) continue;
      if (
        !best ||
        RANK[entry.kind] < RANK[best.kind] ||
        (RANK[entry.kind] === RANK[best.kind] && entry.order < best.order)
      )
        best = entry;
    }
    return best;
  }

  private pump(): void {
    if (this.stopped) return;
    if (this.paused) {
      void this.paused.then(() => this.pump());
      return;
    }
    while (this.flying.size < this.concurrency) {
      const entry = this.next();
      if (!entry) break;
      this.pending.delete(entry.path);
      this.flying.set(entry.path, entry);
      void this.fly(entry);
    }
    this.settle();
  }

  private async fly(entry: Entry): Promise<void> {
    let delay = FIRST_RETRY_MS;
    try {
      await this.save();
      for (;;) {
        if (this.stopped) return;
        const outcome = await this.options.send(entry);
        if (outcome.kind === "sent") {
          await this.options.onSent?.(entry);
          return;
        }
        if (outcome.kind === "refused") {
          await this.options.onRefused?.(entry, outcome.reason, outcome.scope ?? false);
          return;
        }
        if (outcome.kind === "stop") {
          this.stop(outcome.error);
          return;
        }
        if (outcome.kind === "budget") {
          this.paused ??= this.wait(Math.max(1, outcome.seconds) * 1000).then(() => {
            this.paused = null;
          });
          await this.paused;
        } else {
          await this.wait(delay);
          delay = Math.min(delay * 2, LAST_RETRY_MS);
        }
        // A newer version queued meanwhile replaces this one.
        if (this.pending.has(entry.path)) return;
      }
    } catch (error) {
      this.stop(error instanceof Error ? error : new Error(String(error)));
      this.options.onFault?.(error);
    } finally {
      this.flying.delete(entry.path);
      if (!this.stopped) await this.save();
      this.pump();
    }
  }
}
