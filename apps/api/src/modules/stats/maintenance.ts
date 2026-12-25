import { LIMITS } from "@app/types";
import { env } from "../../config/env";
import { BATCH_SIZE, type MaintenanceTask } from "../../db/batch";
import { deleteActivityDaysPastKept, deleteDailyCountsPastKept } from "./queries";

/**
 * Purges counts and days of activity past `LIMITS.statsKeptMonths`. The rollup is its own
 * hourly job, so a day's hashes outlive the day by an hour at most.
 */
export function statsMaintenance(
  zone = env.STATS_TIME_ZONE,
  batchSize = BATCH_SIZE,
): MaintenanceTask[] {
  return [
    {
      label: "statistics' daily counts",
      run: (tx) =>
        deleteDailyCountsPastKept(zone, LIMITS.statsKeptMonths, { ...(tx && { tx }), batchSize }),
    },
    {
      label: "persons' days of activity",
      run: (tx) =>
        deleteActivityDaysPastKept(zone, LIMITS.statsKeptMonths, { ...(tx && { tx }), batchSize }),
    },
  ];
}
