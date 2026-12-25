import type { JobHeartbeat } from "../integrations/pg-boss";

/**
 * The dead-man's switch: a job with no success within twice its period has
 * stopped, and a job that never runs writes no failure. Twice, so a late or
 * retried run is not overdue. A job that never succeeded is measured from
 * its queue's creation.
 */
export interface OverdueJob {
  job: string;
  lastSucceededAt: string | null;
  /** Its reference plus two periods. */
  overdueSince: string;
}

export function overdueJobs(heartbeats: JobHeartbeat[], now: Date): OverdueJob[] {
  return heartbeats.flatMap(({ name, periodMs, lastSucceededAt, queueCreatedAt }) => {
    const since = lastSucceededAt ?? queueCreatedAt;
    const due = since.getTime() + 2 * periodMs;
    return periodMs > 0 && now.getTime() > due
      ? [
          {
            job: name,
            lastSucceededAt: lastSucceededAt?.toISOString() ?? null,
            overdueSince: new Date(due).toISOString(),
          },
        ]
      : [];
  });
}
