import { BATCH_SIZE, drain, type MaintenanceTask, rowsRead } from "../../db/batch";
import { withTransaction } from "../../db/tenant";
import { settledCost } from "./prices";
import { proposalsMaintenance } from "./proposals";
import {
  deleteReservationsById,
  deleteSettledRuns,
  insertActions,
  lockExpiredReservations,
} from "./queries";

/**
 * An expired reservation is an action whose worker died before settling. It is recorded as a
 * `timeout` at the reserved cost, since the vendor may have billed it. The row keeps the
 * reservation's time, so the cost falls in the month the action ran.
 */
export function aiMaintenance(batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    {
      label: "abandoned AI actions recorded",
      run: () =>
        drain({
          label: "abandoned AI actions recorded",
          consumes: true,
          batchSize,
          page: () =>
            withTransaction(async (tx) => {
              const expired = await lockExpiredReservations(batchSize, tx);
              await insertActions(
                expired.map(({ id: _id, expiresAt: _end, amountMicros, ...action }) => ({
                  ...action,
                  outcome: "failed" as const,
                  failure: "timeout" as const,
                  costMicros: settledCost(null, { usage: null, mayHaveBilled: true }, amountMicros),
                })),
                tx,
              );
              return deleteReservationsById(
                expired.map(({ id }) => id),
                tx,
              );
            }),
        }).then(rowsRead),
    },
    {
      label: "settled AI runs deleted",
      run: () =>
        drain({
          label: "settled AI runs deleted",
          consumes: true,
          batchSize,
          page: () => deleteSettledRuns(batchSize),
        }).then(rowsRead),
    },
    ...proposalsMaintenance(batchSize),
  ];
}
