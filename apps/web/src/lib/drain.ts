/**
 * Next's standalone server stops accepting the moment it gets `SIGTERM`, while an edge that
 * discovers its upstreams by polling (Traefik's Swarm provider, every 15 s by default) still
 * routes to the stopping task: each request in between answers 502. So Next's own stop runs
 * only after `SHUTDOWN_DRAIN_MS`, serving meanwhile, `/api/health` answering 503, as the
 * API's readiness does.
 */

// On `globalThis`: instrumentation and a route are bundled apart, each with its own module copy.
const DRAINING = Symbol.for("app.web.draining");
type Flagged = typeof globalThis & { [DRAINING]?: true };

export const draining = (): boolean => (globalThis as Flagged)[DRAINING] === true;

/** What `delayStop()` reads of the process; the process's own by default. */
export interface Signals {
  listeners(signal: "SIGTERM"): ((signal: NodeJS.Signals) => void)[];
  off(signal: "SIGTERM", listener: (signal: NodeJS.Signals) => void): unknown;
  on(signal: "SIGTERM", listener: (signal: NodeJS.Signals) => void): unknown;
}

/**
 * Delays every `SIGTERM` listener installed so far — Next's, which closes the server and
 * finishes what it holds — by `drainMs`, marking the server draining at the signal.
 */
export function delayStop(
  drainMs: number,
  signals: Signals = process,
  later: (run: () => void, ms: number) => unknown = setTimeout,
): void {
  for (const listener of signals.listeners("SIGTERM")) {
    signals.off("SIGTERM", listener);
    signals.on("SIGTERM", (signal) => {
      (globalThis as Flagged)[DRAINING] = true;
      later(() => listener(signal), drainMs);
    });
  }
}
