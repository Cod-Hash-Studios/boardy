import { BATCH_SIZE, type MaintenanceTask } from "../../db/batch";
import { purgeAuditEntriesOlderThan } from "./queries";

/** The only task that destroys a record nothing else holds. */
export function auditMaintenance(retentionDays: number, batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    {
      label: "audit entries",
      run: (tx) => purgeAuditEntriesOlderThan({ days: retentionDays }, { tx, batchSize }),
    },
  ];
}
