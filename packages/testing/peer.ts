import { afterEach } from "bun:test";

/**
 * A local server that stands in for a called service, so the real `fetch`
 * fails as it would against the real one.
 *
 * A request the answer returns nothing for gets 501, and `stop()` throws
 * naming it, so a test that means a refusal must write it.
 */
export interface Peer {
  /** No trailing slash. */
  origin: string;
  /** Throws naming each request it had no answer for. */
  stop(): Promise<void>;
}

type Answer = (request: Request) => Response | undefined | Promise<Response | undefined>;

export function startPeer(answer: Answer): Peer {
  const unanswered: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const answered = await answer(request);
      if (answered) return answered;
      const asked = `${request.method} ${new URL(request.url).pathname}`;
      unanswered.push(asked);
      return new Response(`the peer has no answer for ${asked}`, { status: 501 });
    },
  });
  return {
    origin: `http://127.0.0.1:${server.port}`,
    stop: async () => {
      await server.stop(true);
      if (unanswered.length > 0)
        throw new Error(`the peer was asked what no test answered: ${unanswered.join(", ")}`);
    },
  };
}

/** Call once at the top of a file: it registers the `afterEach` that stops each peer. */
export function peerPerTest(): (answer: Answer) => Promise<string> {
  let current: Peer | null = null;
  afterEach(async () => {
    const stopping = current;
    current = null;
    await stopping?.stop();
  });
  return async (answer) => {
    await current?.stop();
    current = startPeer(answer);
    return current.origin;
  };
}
