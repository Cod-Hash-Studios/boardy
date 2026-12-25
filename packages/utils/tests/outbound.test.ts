import { afterEach, describe, expect, it } from "bun:test";
import { peerPerTest, startPeer } from "@app/testing/peer";
import {
  deadline,
  fetchWithin,
  OversizedAnswer,
  readAtMost,
  UnansweredError,
} from "../src/outbound";

// A real `fetch` against a local server, so real failures are under test.
const peer = peerPerTest();

const lateChunks: ReturnType<typeof setTimeout>[] = [];

afterEach(() => {
  for (const timer of lateChunks.splice(0)) clearTimeout(timer);
});

function stallingBody(ms: number): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"status":'));
        // Cleared after the test, or a late chunk fires into a closed stream during a later test.
        lateChunks.push(
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode('"late"}'));
            controller.close();
          }, ms),
        );
      },
    }),
    { headers: { "content-type": "application/json" } },
  );
}

function heldBody(held: Promise<void>): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"status":'));
        void held.then(() => {
          controller.enqueue(new TextEncoder().encode('"late"}'));
          controller.close();
        });
      },
    }),
    { headers: { "content-type": "application/json" } },
  );
}

async function failure(pending: Promise<unknown>): Promise<UnansweredError> {
  const error = await pending.then(
    () => null,
    (rejection: unknown) => rejection,
  );
  expect(error).toBeInstanceOf(UnansweredError);
  return error as UnansweredError;
}

describe("fetchWithin", () => {
  it("answers the response, its body read", async () => {
    const url = await peer(() => Response.json({ ok: true }, { status: 201 }));
    const response = await fetchWithin(1_000, url);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("answers a response that cannot carry a body", async () => {
    const url = await peer(() => new Response(null, { status: 204 }));
    expect((await fetchWithin(1_000, url)).status).toBe(204);
  });

  it("gives up on a peer that does not answer in time, as a timeout", async () => {
    const url = await peer(() => Bun.sleep(2_000).then(() => new Response("late")));
    const stopped = await failure(fetchWithin(50, url));
    expect(stopped.reason).toBe("timeout");
    expect((stopped.cause as Error).name).toBe("TimeoutError");
  });

  it("gives up on a body that stalls after the headers, as a timeout", async () => {
    const url = await peer(() => stallingBody(2_000));
    expect((await failure(fetchWithin(100, url))).reason).toBe("timeout");
  });

  it("leaves a body the caller streams on uncut once the headers arrived", async () => {
    // A twin deadline started after the headers proves the request's has
    // passed, by an abort rather than a clock. The bound is generous so a loaded machine meets it.
    const HEADERS_WITHIN = 1_000;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const url = await peer(() => heldBody(held));
    const response = await fetchWithin(HEADERS_WITHIN, url, undefined, (answered) => answered);
    const twin = deadline(HEADERS_WITHIN);
    await new Promise((passed) => twin.signal.addEventListener("abort", passed, { once: true }));
    twin.release();
    release();
    expect(await response.text()).toBe('{"status":"late"}');
  });

  it("stops when the caller's signal aborts, as abandoned", async () => {
    const url = await peer(() => Bun.sleep(2_000).then(() => new Response("late")));
    const caller = new AbortController();
    const pending = fetchWithin(1_000, url, { signal: caller.signal });
    caller.abort();
    expect((await failure(pending)).reason).toBe("aborted");
  });

  it("names a connection that fails a network failure", async () => {
    const gone = startPeer(() => new Response("never read"));
    await gone.stop();
    expect((await failure(fetchWithin(1_000, gone.origin))).reason).toBe("network");
  });

  it("lets go of the caller's signal once the body is read, so a long-lived signal gathers no listener", async () => {
    const url = await peer(() => Response.json({ status: "ok" }));
    const caller = new AbortController();
    const listening = new Set<unknown>();
    const add = caller.signal.addEventListener.bind(caller.signal);
    const remove = caller.signal.removeEventListener.bind(caller.signal);
    caller.signal.addEventListener = (type: string, listener: unknown, options?: unknown) => {
      listening.add(listener);
      add(type, listener as EventListener, options as AddEventListenerOptions);
    };
    caller.signal.removeEventListener = (type: string, listener: unknown) => {
      listening.delete(listener);
      remove(type, listener as EventListener);
    };
    for (let call = 0; call < 3; call++) await fetchWithin(1_000, url, { signal: caller.signal });
    expect(listening.size).toBe(0);
  });

  it("refuses an answer longer than the read allows, its body cut off unread", async () => {
    const url = await peer(() => new Response("x".repeat(2_048)));
    const refused = await fetchWithin(1_000, url, undefined, readAtMost(1_024)).then(
      () => null,
      (rejection: unknown) => rejection,
    );
    expect(refused).toBeInstanceOf(OversizedAnswer);
    const kept = await fetchWithin(1_000, url, undefined, readAtMost(4_096));
    expect((await kept.text()).length).toBe(2_048);
  });

  it("lets a fault in the code through", async () => {
    const url = await peer(() => new Response("{"));
    await expect(
      fetchWithin(1_000, url, undefined, async (response) => JSON.parse(await response.text())),
    ).rejects.toBeInstanceOf(SyntaxError);
  });
});

function chunked(...chunks: Uint8Array[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
    { headers: { "content-type": "application/json", "x-request-id": "r1" } },
  );
}

const NativeResponse = Response;

/** Reads bytes as Latin-1, as React Native's `whatwg-fetch` does. */
class LatinResponse extends NativeResponse {
  /** `readAtMost()`'s probe counts as one. */
  static bytesBodies = 0;

  constructor(body?: BodyInit | null, init?: ResponseInit) {
    if (body instanceof Uint8Array) LatinResponse.bytesBodies++;
    super(
      body instanceof Uint8Array
        ? Array.from(body, (byte) => String.fromCharCode(byte)).join("")
        : body,
      init,
    );
  }
}

async function withResponse<T>(kind: typeof Response, run: () => Promise<T>): Promise<T> {
  globalThis.Response = kind;
  try {
    return await run();
  } finally {
    globalThis.Response = NativeResponse;
  }
}

describe("readAtMost's body", () => {
  const NAME = new TextEncoder().encode('{"name":"Zoé ณัฐ"}');
  // Split inside the two bytes of `é` and the three of `ณ`.
  const SPLIT = [NAME.subarray(0, 11), NAME.subarray(11, 16), NAME.subarray(16)];

  it("reads a text split inside its characters back whole, its headers kept", async () => {
    const read = await readAtMost(1_024)(chunked(...SPLIT));
    expect(await read.json()).toEqual({ name: "Zoé ณัฐ" });
    expect(read.headers.get("x-request-id")).toBe("r1");
  });

  it("keeps bytes that are no UTF-8 where the runtime's Response holds bytes", async () => {
    const bytes = Uint8Array.of(0xff, 0x00, 0xc3, 0x28);
    const read = await readAtMost(1_024)(chunked(bytes));
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(bytes);
  });

  it("reads an empty body as empty", async () => {
    expect(await (await readAtMost(1_024)(chunked())).text()).toBe("");
  });

  async function bytesBack(): Promise<Uint8Array> {
    const read = await readAtMost(1_024)(chunked(Uint8Array.of(0xff, 0x00)));
    return new Uint8Array(await read.arrayBuffer());
  }

  async function textBack(): Promise<{ kept: boolean; text: string }> {
    return withResponse(LatinResponse, async () => {
      const read = await readAtMost(1_024)(chunked(...SPLIT));
      return { kept: read instanceof LatinResponse, text: await read.text() };
    });
  }

  it("keeps the text where the runtime's Response reads bytes as Latin-1, after a Response that holds them", async () => {
    expect(await bytesBack()).toEqual(Uint8Array.of(0xff, 0x00));
    expect(await textBack()).toEqual({ kept: true, text: '{"name":"Zoé ณัฐ"}' });
  });

  it("keeps the bytes where the runtime's Response holds them, after one that reads them as Latin-1", async () => {
    expect(await textBack()).toEqual({ kept: true, text: '{"name":"Zoé ณัฐ"}' });
    expect(await bytesBack()).toEqual(Uint8Array.of(0xff, 0x00));
  });

  it("keeps the text where the runtime's Response throws on bytes", async () => {
    class RefusingResponse extends NativeResponse {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        if (body instanceof Uint8Array) throw new Error("bytes are not supported");
        super(body, init);
      }
    }
    const text = await withResponse(RefusingResponse, async () =>
      (await readAtMost(1_024)(chunked(...SPLIT))).text(),
    );
    expect(text).toBe('{"name":"Zoé ณัฐ"}');
  });

  it("asks a runtime's Response once, for two reads at once and every read after", async () => {
    await withResponse(LatinResponse, async () => {
      const before = LatinResponse.bytesBodies;
      const [one, two] = await Promise.all([
        readAtMost(1_024)(chunked(...SPLIT)),
        readAtMost(1_024)(chunked(...SPLIT)),
      ]);
      await readAtMost(1_024)(chunked(...SPLIT));
      expect(await one.text()).toBe(await two.text());
      // The probe is cached, so an earlier test may already have run it.
      expect(LatinResponse.bytesBodies - before).toBeLessThanOrEqual(1);
    });
  });
});

describe("deadline", () => {
  it("says what stopped it, and nothing once cleared in time", async () => {
    const early = deadline(10);
    await new Promise((resolve) => early.signal.addEventListener("abort", resolve));
    expect(early.stoppedBy()).toBe("timeout");
    expect((early.signal.reason as DOMException).name).toBe("TimeoutError");

    const cleared = deadline(10);
    cleared.clear();
    // A longer timer set after it fires after the cleared one would have.
    const later = deadline(20);
    await new Promise((resolve) => later.signal.addEventListener("abort", resolve));
    expect(cleared.stoppedBy()).toBeNull();
    expect(cleared.signal.aborted).toBe(false);
  });

  it("no longer follows the caller's signal once released", () => {
    const caller = new AbortController();
    const within = deadline(1_000, caller.signal);
    within.release();
    caller.abort();
    expect(within.stoppedBy()).toBeNull();
    expect(within.signal.aborted).toBe(false);
  });

  it("follows the caller's signal, even after the timer is cleared", () => {
    const caller = new AbortController();
    const within = deadline(1_000, caller.signal);
    within.clear();
    caller.abort();
    expect(within.stoppedBy()).toBe("aborted");
    expect(within.signal.aborted).toBe(true);
  });
});
