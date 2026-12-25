import { BATCH_SIZE, type MaintenanceTask } from "../../db/batch";
import { deleteClosedLinks } from "./queries";

/** How long a client's link that opens nothing any more keeps its client's name. */
export const CLOSED_LINK_DAYS = 30;

export function proposalsMaintenance(batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    {
      label: "clients' links closed",
      run: (tx) => deleteClosedLinks({ days: CLOSED_LINK_DAYS }, { tx, batchSize }),
    },
  ];
}
