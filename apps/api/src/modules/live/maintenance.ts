import { BATCH_SIZE, type MaintenanceTask } from "../../db/batch";
import { deleteStaleContexts } from "./queries";

/**
 * A context no tab refreshed for this long: its instance stopped without deleting it. Far past the
 * three heartbeats `contextOf` reads within, so the sweep never takes one still read.
 */
export const CONTEXT_KEPT_SECONDS = 600;

export function liveMaintenance(batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    {
      label: "stale board contexts",
      run: (tx) => deleteStaleContexts(CONTEXT_KEPT_SECONDS, { tx, batchSize }),
    },
  ];
}
