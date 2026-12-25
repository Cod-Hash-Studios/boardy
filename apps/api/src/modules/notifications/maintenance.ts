import { LIMITS } from "@app/types";
import { BATCH_SIZE, type MaintenanceTask } from "../../db/batch";
import {
  deleteDevicesUnseenFor,
  deleteEmailEventsOlderThan,
  deleteNotificationsOlderThan,
} from "./queries";

export function notificationsMaintenance(batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    {
      label: "notifications",
      run: (tx) =>
        deleteNotificationsOlderThan({ days: LIMITS.notificationRetentionDays }, { tx, batchSize }),
    },
    {
      label: "notification email events",
      run: (tx) =>
        deleteEmailEventsOlderThan({ days: LIMITS.notificationRetentionDays }, { tx, batchSize }),
    },
    {
      label: "devices",
      run: (tx) => deleteDevicesUnseenFor({ days: LIMITS.deviceStaleDays }, { tx, batchSize }),
    },
  ];
}
