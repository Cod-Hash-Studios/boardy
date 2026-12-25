import { BATCH_SIZE, type MaintenanceTask } from "../../db/batch";
import { deleteBucketsUntouchedSince, deleteThrottlesOlderThan } from "./queries";
import { THROTTLE_KEPT_DAYS } from "./service";

/** Safe because `consumeThrottle()` refuses any window as long as `THROTTLE_KEPT_DAYS`. */
export function rateLimitMaintenance(batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    {
      label: "throttles",
      run: (tx) => deleteThrottlesOlderThan({ days: THROTTLE_KEPT_DAYS }, { tx, batchSize }),
    },
    // A missing bucket is a full one, so a bucket untouched a day is deleted with nothing lost.
    {
      label: "throttle buckets",
      run: (tx) => deleteBucketsUntouchedSince({ days: THROTTLE_KEPT_DAYS }, { tx, batchSize }),
    },
  ];
}
