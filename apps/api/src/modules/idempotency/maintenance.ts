import { BATCH_SIZE, type MaintenanceTask } from "../../db/batch";
import { deleteExpiredKeys } from "./queries";

export function idempotencyMaintenance(batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    {
      label: "idempotency keys",
      run: (tx) => deleteExpiredKeys({ tx, batchSize }),
    },
  ];
}
