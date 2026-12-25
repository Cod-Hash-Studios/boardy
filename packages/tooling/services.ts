/**
 * Starts the Postgres a suite needs from `docker-compose.yml` and waits until
 * it is healthy. No suite uses object storage, so only Postgres is started. A
 * database that already answers, or one off the loopback, is left alone.
 */

import { ROOT, run } from "./lib";

export const SUITE_SERVICES = ["postgres"] as const;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export async function answers(hostname: string, port: number): Promise<boolean> {
  const connected = Bun.connect({
    hostname: hostname.replace(/^\[|\]$/g, ""),
    port,
    socket: { data() {}, open: (socket) => void socket.end() },
  }).then(
    () => true,
    () => false,
  );
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 1_000).unref());
  return Promise.race([connected, late]);
}

export interface ServiceProbes {
  answers: typeof answers;
  run: typeof run;
  /** Where `POSTGRES_HOST_PORT` is read. */
  env: Record<string, string | undefined>;
}

/** Returns why the database could not be reached, or `null` once it can. */
export async function startServices(
  databaseUrl: string,
  probes: ServiceProbes = { answers, run, env: process.env },
): Promise<string | null> {
  const url = new URL(databaseUrl);
  if (!LOOPBACK.has(url.hostname)) return null;
  const port = url.port || "5432";
  if (await probes.answers(url.hostname, Number(port))) return null;
  const services = SUITE_SERVICES.join(", ");
  const up = await probes.run(
    ["docker", "compose", "up", "--detach", "--wait", ...SUITE_SERVICES],
    {
      cwd: ROOT,
    },
  );
  if (up.code === 0) {
    // Compose may publish on another port than the one DATABASE_URL names.
    if (await probes.answers(url.hostname, Number(port))) return null;
    const published = probes.env.POSTGRES_HOST_PORT || "5432";
    return `docker compose started ${services}, but nothing answers on ${url.host}: DATABASE_URL names port ${port}, and Compose publishes Postgres on POSTGRES_HOST_PORT, ${published}`;
  }
  const said = `${up.stdout}\n${up.stderr}`.trim().split("\n").slice(-3).join(" ");
  if (up.code === 127)
    return `nothing answers on ${url.host} and docker is not found: the suite needs ${services} of docker-compose.yml; install Docker, or start a Postgres of your own there`;
  if (
    /Cannot connect to the Docker daemon|docker daemon is not running|error during connect/i.test(
      said,
    )
  )
    return `nothing answers on ${url.host} and Docker is not running: start it, then run the suite again (it starts ${services} itself)`;
  return `nothing answers on ${url.host}, and docker compose up --wait ${services} failed (exit ${up.code}): ${said}`;
}
