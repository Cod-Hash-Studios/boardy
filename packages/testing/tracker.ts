/**
 * Runs each app's real error-tracker client against a stand-in transport, so
 * a hook dropped from the options lets a canary out.
 */
import { type Canary, canaryEvent, canarySpan } from "./canary";

/** The same across Sentry's SDKs. */
export interface TrackerClient {
  captureEvent(event: Record<string, unknown>): unknown;
  flush(timeout?: number): PromiseLike<boolean>;
  getOptions(): object;
}

export function standInTransport(): {
  transport: () => {
    send: (envelope: unknown) => Promise<object>;
    flush: () => Promise<boolean>;
  };
  sent: unknown[];
} {
  const sent: unknown[] = [];
  const send = async (envelope: unknown) => {
    const items: unknown = Array.isArray(envelope) ? envelope[1] : [];
    if (Array.isArray(items)) for (const item of items) if (Array.isArray(item)) sent.push(item[1]);
    return {};
  };
  return { transport: () => ({ send, flush: async () => true }), sent };
}

/**
 * Sentry 11 streams spans instead of transactions, so a span also passes
 * `beforeSendSpan`. A client without that hook throws.
 */
export async function trackerSends(
  client: TrackerClient,
  sent: unknown[],
  canary: Canary,
  { transactions = false }: { transactions?: boolean } = {},
): Promise<unknown[]> {
  sent.length = 0;
  const event = canaryEvent(canary);
  client.captureEvent(event);
  if (transactions)
    client.captureEvent({
      ...event,
      type: "transaction",
      transaction: canary.record.message,
      start_timestamp: 1,
      timestamp: 2,
      spans: [],
    });
  await client.flush(5_000);
  // Nothing sent would pass whatever the hooks let through.
  if (sent.length === 0) throw new Error("the client sent no event to its stand-in transport");
  const hook: unknown = Reflect.get(client.getOptions(), "beforeSendSpan");
  if (typeof hook !== "function")
    throw new Error("the client's options hold no beforeSendSpan: a streamed span leaves as it is");
  return [...sent, hook(canarySpan(canary.record))];
}
