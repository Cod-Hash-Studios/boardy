/**
 * The pool's size and name by entry file. The worker gets a small pool:
 * its statements never hold a connection while waiting on another, so a
 * small pool caps throughput but never deadlocks. Every other entry takes the API's.
 *
 * At most, the API holds `DATABASE_POOL_MAX` plus the probe's one (plus the
 * migrator's two at boot), and the worker `WORKER_DB_POOL_MAX` plus
 * pg-boss's three, the one it listens on for a job written and the probe's one, its supervisor three
 * more (`jobs/supervise.ts`). Across replicas the sum must stay below `max_connections` less the
 * provider's reserve.
 */
const WORKER_ENTRY = /[\\/]jobs[\\/]worker\.[jt]s$/;

export function applicationPoolFor(
  main: string,
  env: { appName: string; DATABASE_POOL_MAX: number; WORKER_DB_POOL_MAX: number },
): { applicationName: string; max: number } {
  return WORKER_ENTRY.test(main)
    ? { applicationName: `${env.appName}-worker`, max: env.WORKER_DB_POOL_MAX }
    : { applicationName: `${env.appName}-api`, max: env.DATABASE_POOL_MAX };
}
