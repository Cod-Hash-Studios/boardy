/** Several worktrees run servers at once on one machine, so a fixed port would fail or reach another run. */

import { createServer } from "node:net";
import { networkInterfaces } from "node:os";

/** Every address of the machine. Bun's `node:net` asks for `::` even without IPv6, as in a container, where Node's falls back. */
export const EVERY_ADDRESS = Object.values(networkInterfaces())
  .flat()
  .some((address) => address?.family === "IPv6")
  ? "::"
  : "0.0.0.0";

/** Listens on every address, as Node's and Bun's servers do by default. Port 0 asks for any free one. */
function claim(port: number): Promise<number | null> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(null));
    server.listen({ port, host: EVERY_ADDRESS, exclusive: true }, () => {
      const address = server.address();
      const got = typeof address === "object" && address !== null ? address.port : null;
      server.close(() => resolve(got));
    });
  });
}

async function holderOf(port: number): Promise<string> {
  try {
    const listed = Bun.spawnSync(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"]);
    const text = listed.stdout.toString();
    const pid = text.match(/^p(\d+)$/m)?.[1];
    const command = text.match(/^c(.+)$/m)?.[1];
    return pid ? `${command ?? "a process"}, pid ${pid}` : "a process lsof does not name";
  } catch {
    return "a process lsof does not name";
  }
}

/**
 * The build fixes the stand-ins' ports, one per machine, so a second run waits instead of failing a spec.
 * It names each holder once and never stops it.
 */
export async function waitForPorts(
  ports: readonly number[],
  {
    log = (line: string) => console.log(line),
    holder = holderOf,
    pause = (ms: number) => Bun.sleep(ms),
  }: {
    log?: (line: string) => void;
    holder?: (port: number) => Promise<string>;
    pause?: (ms: number) => Promise<void>;
  } = {},
): Promise<void> {
  for (const port of ports) {
    let said = false;
    while ((await claim(port)) === null) {
      if (!said)
        log(
          `WAIT   port ${port}, which the suite's build fixed, is held by ${await holder(port)}: the suite waits for it`,
        );
      said = true;
      await pause(2_000);
    }
  }
}

/**
 * A lone run gets the usual address, and a second never collides with the first.
 * Another process can still take the port before the server starts, which then fails loudly.
 */
export async function availablePort(preferred: number, taken: number[] = []): Promise<number> {
  const got = taken.includes(preferred) ? null : await claim(preferred);
  if (got !== null && !taken.includes(got)) return got;
  for (;;) {
    const port = await claim(0);
    if (port === null) throw new Error("the system has no free port");
    if (!taken.includes(port)) return port;
  }
}
