import { HOUR, SECOND, secondsOf } from "@app/utils/time";
import { log } from "../../common/logger";
import {
  deleteOutside,
  type KeptOutside,
  type OutsideDeletion,
  type OutsideDeletionRule,
  warnKeptOutside,
} from "../../common/outside-deletion";
import { env } from "../../config/env";
import { drain, type MaintenanceTask } from "../../db/batch";
import {
  createObjectStore,
  type ObjectStore,
  ObjectStoreError,
  type OpenUpload,
} from "../../integrations/object-storage";
import { isObjectKey, type ObjectKey } from "./keys";
import { countSweepFailure, deleteStoredObject, sweepCandidates } from "./queries";
import { STORAGE_RULES, type StorageRule } from "./rules";

/**
 * Long enough for the row that follows `storage.store()` to have committed. Judged by the
 * database's clock, which wrote the ledger row.
 */
export const SWEEP_GRACE_SECONDS = secondsOf(HOUR);
/** Past this, a failing object is logged and left. */
export const SWEEP_MAX_ATTEMPTS = 5;
const SWEPT: OutsideDeletionRule = {
  what: "an object no row names",
  maxAttempts: SWEEP_MAX_ATTEMPTS,
};
const UNFINISHED: OutsideDeletionRule = { what: "an upload in parts never finished" };
/** A batch of the ledger, and the most batches one run reads. */
const BATCH = 500;
const MAX_BATCHES = 100;

export interface SweepDeps {
  store: ObjectStore | null;
  batchSize?: number;
  maxBatches?: number;
}

/**
 * Deletes every ledger object no `OBJECT_COLUMNS` column names and past its grace, then its
 * row, oldest first, through `deleteOutside()`. A failed delete keeps the row, counted, for
 * the next run. A bounded run resumes by construction, since what it deleted is gone.
 */
export async function sweepObjects(deps: SweepDeps): Promise<number> {
  const { store } = deps;
  if (!store) return 0;
  const batchSize = deps.batchSize ?? BATCH;
  const steps: OutsideDeletion<ObjectKey> = {
    remove: async (key) => {
      try {
        await store.remove(key);
        return "confirmed";
      } catch (error) {
        if (!(error instanceof ObjectStoreError)) throw error;
        return { failure: error.failure };
      }
    },
    confirmed: (key) => deleteStoredObject(key),
    failed: (key) => countSweepFailure(key),
  };
  let deleted = 0;
  const kept: KeptOutside = { count: 0, failure: null };
  await drain({
    label: "objects no row names",
    batchSize,
    maxBatches: deps.maxBatches ?? MAX_BATCHES,
    page: (after: { storedAt: string; key: string } | null) =>
      sweepCandidates(SWEEP_GRACE_SECONDS, SWEEP_MAX_ATTEMPTS, after, batchSize),
    cursorOf: ({ storedAt, key }) => ({ storedAt, key }),
    each: async ({ key }) => {
      const outcome = await deleteOutside(SWEPT, steps, key);
      if (outcome.status === "deleted") deleted++;
      if (outcome.status === "kept") {
        kept.count++;
        kept.failure = outcome.failure;
      }
    },
  });
  warnKeptOutside(SWEPT, kept);
  return deleted;
}

/** Whether the last run was refused, and it was logged. Tests reset it. */
export const refusedUploads = { warned: false };

/**
 * Abandons every upload in parts of ours still open past the sweep's grace, by which none can be
 * finished (`PARTS_WINDOW_SECONDS`). Its parts take the store's disk, and no read of its objects
 * shows them. Read from the store alone, so one whose ledger row is gone is found too. A missing
 * right is said once, until a run is no longer refused.
 */
export async function abandonUploads(
  store: ObjectStore | null,
  rules: Record<string, StorageRule> = STORAGE_RULES,
): Promise<number> {
  if (!store) return 0;
  const before = Date.now() - SWEEP_GRACE_SECONDS * SECOND;
  const purposes = Object.keys(rules);
  const kept: KeptOutside = { count: 0, failure: null };
  let refused = false;
  let abandoned = 0;
  const asked = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof ObjectStoreError)) throw error;
      if (error.failure === "refused") refused = true;
      else {
        kept.count++;
        kept.failure = error.failure;
      }
    }
  };
  let open: OpenUpload[] = [];
  await asked(async () => {
    open = await store.openUploads();
  });
  for (const { key, upload, begunAt } of open)
    if (isObjectKey(key, purposes) && begunAt.getTime() <= before)
      await asked(async () => {
        await store.abortParts(key, upload);
        abandoned++;
      });
  warnKeptOutside(UNFINISHED, kept);
  if (refused && !refusedUploads.warned)
    log.warn("the store refuses to list or abort the uploads in parts never finished: they stay", {
      needs: ["s3:ListBucketMultipartUploads", "s3:AbortMultipartUpload"],
    });
  refusedUploads.warned = refused;
  return abandoned;
}

/** Run by the cleanup (`jobs/cleanup-tasks.ts`). */
export function storageMaintenance(): MaintenanceTask[] {
  const store = env.storage ? createObjectStore(env.storage) : null;
  return [
    { label: "objects no row names deleted", run: () => sweepObjects({ store }) },
    { label: "uploads in parts never finished abandoned", run: () => abandonUploads(store) },
  ];
}
