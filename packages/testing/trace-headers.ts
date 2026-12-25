/**
 * Bun alone: it starts hosts and a child with Bun's own API. The mobile suite, on Node, reads its
 * options by their patterns instead (`apps/mobile/tests/error-tracker.test.ts`).
 */
/** The headers by which a tracker continues its trace in another service. */
const TRACE_HEADERS = ["sentry-trace", "baggage", "traceparent"] as const;

/**
 * Which hosts a tracker's trace headers reach: our API's, which it may trace into, and a foreign
 * one, which it must not. Read in a child process, since an SDK's `init()` patches `fetch` for the
 * process's lifetime. `setup` is the child's code that starts the tracker for `apiOrigin`, run
 * from `cwd` so it resolves the app's imports; the child then fetches both hosts.
 */
export async function traceHeadersReach(
  cwd: string,
  setup: (apiOrigin: string) => string,
): Promise<{ api: boolean; foreign: boolean }> {
  const reached = { api: false, foreign: false };
  const host = (name: keyof typeof reached) =>
    Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => {
        if (TRACE_HEADERS.some((header) => request.headers.has(header))) reached[name] = true;
        return new Response("ok");
      },
    });
  const api = host("api");
  const foreign = host("foreign");
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `${setup(api.url.origin)}
await fetch(${JSON.stringify(`${api.url.origin}/api/v1/me`)});
await fetch(${JSON.stringify(`${foreign.url.origin}/v1/send`)});
process.exit(0);`,
      ],
      { cwd, env: process.env, stdout: "ignore", stderr: "pipe" },
    );
    if ((await child.exited) !== 0)
      throw new Error(`The tracker's child failed: ${await new Response(child.stderr).text()}`);
    return reached;
  } finally {
    await Promise.all([api.stop(true), foreign.stop(true)]);
  }
}
