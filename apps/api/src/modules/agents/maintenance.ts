import { BATCH_SIZE, type MaintenanceTask } from "../../db/batch";
import { sweepGrants } from "./queries";

export function agentsMaintenance(batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    {
      label: "connector codes nobody exchanged",
      run: (tx) => sweepGrants({ tx, batchSize }),
    },
  ];
}
