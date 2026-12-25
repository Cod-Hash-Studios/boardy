import {
  CHANNEL_LIMITS,
  CHANNEL_VERSION,
  type ScreenCommand,
  type ScreenMessage,
  screenMessageSchema,
} from "@app/types/modules/screens/channel";

/**
 * What a value read from a page weighs: its characters, and one for each value and each key, counted
 * no further than `limit`, so a page never makes the board walk what it sent. Anything but plain
 * data (a buffer, a map, a file) weighs more than any limit: no message holds one.
 */
function weighs(value: unknown, limit: number): number {
  let weight = 0;
  const left = [value];
  while (left.length > 0 && weight <= limit) {
    const one = left.pop();
    weight += typeof one === "string" ? one.length + 1 : 1;
    if (typeof one !== "object" || one === null) continue;
    const plain = Array.isArray(one) || Object.getPrototypeOf(one) === Object.prototype;
    if (!plain) return Number.POSITIVE_INFINITY;
    // Its length, not what it holds: an empty array of four billion places is walked by a schema.
    if (Array.isArray(one)) weight += one.length;
    for (const key in one) {
      weight += key.length;
      if (weight > limit) break;
      left.push((one as Record<string, unknown>)[key]);
    }
  }
  return weight;
}

/** So many a second, a second's worth saved up at most. */
class Allowance {
  readonly #perSecond: number;
  #left: number;
  #at = performance.now();

  constructor(perSecond: number) {
    this.#perSecond = perSecond;
    this.#left = perSecond;
  }

  spend(): boolean {
    const now = performance.now();
    this.#left = Math.min(
      this.#perSecond,
      this.#left + ((now - this.#at) * this.#perSecond) / 1000,
    );
    this.#at = now;
    if (this.#left < 1) return false;
    this.#left--;
    return true;
  }
}

/**
 * The board's end of the channel to one frame it laid (decision 0032): a port for each document that
 * says it is ready, what comes through it parsed and counted, and all of it ended past a bound. It
 * says that a message is well formed and which frame spoke, never that what it says is true.
 */
export class ScreenChannel {
  #port: MessagePort | null = null;
  #ended = false;
  readonly #messages = new Allowance(CHANNEL_LIMITS.messagesPerSecond);
  readonly #edits = new Allowance(CHANNEL_LIMITS.editsPerSecond);

  readonly #heard: (message: ScreenMessage) => void;
  readonly #flooded: () => void;

  /** `flooded`: the page went past a bound, and nothing more is heard of it. */
  constructor(heard: (message: ScreenMessage) => void, flooded: () => void) {
    this.#heard = heard;
    this.#flooded = flooded;
  }

  /** Whether a message the frame posted to the window is within its count, the port's included. */
  admits(): boolean {
    if (this.#ended) return false;
    if (this.#messages.spend()) return true;
    this.#end();
    return false;
  }

  /** A document said it is ready: its own port, the one of the document before closed. */
  open(page: Window): void {
    if (this.#ended) return;
    this.close();
    const { port1, port2 } = new MessageChannel();
    this.#port = port1;
    port1.onmessage = (event) => {
      if (this.#port === port1) this.#read(event.data);
    };
    // A sandboxed page's origin is opaque: no address names it, the window alone does.
    page.postMessage({ type: "boardy:port", v: CHANNEL_VERSION }, "*", [port2]);
  }

  tell(command: ScreenCommand): void {
    this.#port?.postMessage({ ...command, v: CHANNEL_VERSION });
  }

  close(): void {
    this.#port?.close();
    this.#port = null;
  }

  #read(data: unknown): void {
    if (!this.admits()) return;
    const edits = (data as { type?: unknown } | null)?.type === "edits";
    const limit = edits ? CHANNEL_LIMITS.edits : CHANNEL_LIMITS.message;
    if (weighs(data, limit) > limit || (edits && !this.#edits.spend())) {
      this.#end();
      return;
    }
    const message = screenMessageSchema.safeParse(data);
    if (message.success) this.#heard(message.data);
  }

  #end(): void {
    this.#ended = true;
    this.close();
    this.#flooded();
  }
}
