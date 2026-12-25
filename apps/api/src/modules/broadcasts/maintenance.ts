import { LIMITS } from "@app/types";
import type { MaintenanceTask } from "../../db/batch";
import { freezeTotalsBeforePurge } from "./service";

/**
 * Freezes a day before the purge. If a freeze fails, the same run's purge
 * still goes on, so the margin leaves the next run time to freeze it.
 */
export function broadcastsMaintenance(): MaintenanceTask[] {
  return [
    {
      label: "broadcast totals frozen",
      run: () => freezeTotalsBeforePurge({ days: LIMITS.notificationRetentionDays - 1 }),
    },
  ];
}
