import { SECOND } from "@app/utils/time";
import type { z } from "zod";
import { reportError } from "../common/observability";
import {
  type JobRun,
  type OnDemandJob,
  type OnDemandJobDeclaration,
  onDemandJob,
} from "../integrations/pg-boss";
import { createJobSender, type EnqueueOptions } from "../integrations/pg-boss/sender";
import type { WakeJob } from "../integrations/pg-boss/wake";
import { db } from "./client";
import { type Grant, gatheredAfterCommit, grantAccess, inTransaction, type Tx } from "./tenant";

/** The process's job sender, on the application's client, so jobs enqueue in the caller's transaction. */
const sender = createJobSender(db, (error) => reportError("job sender error", error));

/** A job on one organization's rows. It is enqueued with a grant, and its work gets that grant back. */
export interface OrganizationJob<S extends z.ZodObject = z.ZodObject, N extends string = string>
  extends OnDemandJob<S, N> {
  readonly inOrganization: true;
}

type NamesNoOrganization<S extends z.ZodObject> =
  z.infer<S> extends { organizationId: unknown } ? never : OnDemandJob<S>;

/**
 * Enqueues one job per payload in `tx`, so the jobs exist only if it commits.
 * `tx` is explicit, not ambient: a deferred transaction not yet opened would
 * put the insert on the pool.
 *
 * An organization job takes the enqueuer's grant, which overwrites the
 * payload's `organizationId`. Any other payload naming an organization does
 * not compile.
 */
export function enqueue<S extends z.ZodObject>(
  job: OrganizationJob<S>,
  grant: Grant,
  payloads: readonly Omit<z.infer<S>, "organizationId">[],
  tx: Tx,
  options?: EnqueueOptions,
): Promise<void>;
export function enqueue<S extends z.ZodObject>(
  job: NamesNoOrganization<S>,
  payloads: readonly z.infer<S>[],
  tx: Tx,
): Promise<void>;
export function enqueue<S extends z.ZodObject>(
  job: OnDemandJob<S> | OrganizationJob<S>,
  ...rest: [Grant, readonly object[], Tx, EnqueueOptions?] | [readonly z.infer<S>[], Tx]
): Promise<void> {
  if (rest.length >= 3) {
    const [grant, payloads, tx, options] = rest as [Grant, readonly object[], Tx, EnqueueOptions?];
    return sender.enqueue(
      job,
      payloads.map(
        (payload) => ({ ...payload, organizationId: grant.organizationId }) as z.infer<S>,
      ),
      tx,
      options,
    );
  }
  const [payloads, tx] = rest as [readonly z.infer<S>[], Tx];
  return sender.enqueue(job, payloads, tx);
}

export type NamingOrganization<S extends z.ZodObject> =
  z.infer<S> extends {
    organizationId: string;
  }
    ? S
    : never;

export interface OrganizationJobDeclaration<S extends z.ZodObject, N extends string = string>
  extends Omit<OnDemandJobDeclaration<S, N>, "run" | "onGiveUp"> {
  run: (grant: Grant, payload: z.infer<S>, run: JobRun) => Promise<void>;
  onGiveUp?: (grant: Grant, payload: z.infer<S>, output: unknown) => Promise<void>;
}

/**
 * Declares an organization job, the one door from a job to a tenant's rows.
 * Its run and give-up get a grant for the organization `enqueue()` wrote. The
 * returned handle holds no work, so no holder can run it on its own payload.
 */
export function organizationJob<S extends z.ZodObject, const N extends string>(
  job: OrganizationJobDeclaration<S, N> & { payload: NamingOrganization<S> },
): OrganizationJob<S, N> {
  const grantOf = (payload: z.infer<S>) =>
    grantAccess((payload as { organizationId: string }).organizationId, "job-payload");
  const { run, onGiveUp, ...declared } = job;
  const handle = onDemandJob<S, N>({
    ...declared,
    run: (payload, attempt) => run(grantOf(payload), payload, attempt),
    onGiveUp: onGiveUp && ((payload, output) => onGiveUp(grantOf(payload), payload, output)),
  });
  // Mark the object the work is registered by.
  return Object.assign(handle, { inOrganization: true as const });
}

/** The `gatheredAfterCommit()` key of a transaction's wakes. */
const WAKES = {};

/** Per job, its wake instants, `undefined` for at once. */
type Wakes = Map<WakeJob, Map<number | undefined, Date | undefined>>;

async function sendWakes(gathered: Wakes): Promise<void> {
  for (const [job, at] of gathered) await sender.wake(job, [...at.values()]);
}

/**
 * Wakes `job` now or at `at`. Inside a transaction the wakes are sent after
 * the commit, one statement per job. Sent inside, the job could run before
 * the commit and find nothing. A failed wake is reported and left to the sweep.
 */
export async function wake(job: WakeJob, at?: Date): Promise<void> {
  if (!inTransaction()) return sender.wake(job, [at]);
  const gathered = gatheredAfterCommit<Wakes>(WAKES, () => new Map(), sendWakes);
  let instants = gathered.get(job);
  if (!instants) {
    instants = new Map();
    gathered.set(job, instants);
  }
  instants.set(at ? Math.ceil(at.getTime() / SECOND) : undefined, at);
}

/** Whether one of these jobs runs or is due, in any organization: it answers that alone, no payload. */
export const anyDue = sender.anyDue;

/** Started at each process's boot, outside any transaction. */
export const startJobSender = sender.start;

export const stopJobSender = sender.stop;
