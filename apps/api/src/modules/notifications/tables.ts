import type { TableDescriptor } from "../../db/table-descriptor";
import {
  devices,
  notificationDeliveries,
  notificationEmailEvents,
  notificationPreferences,
  notificationSettings,
  notifications,
} from "./schema";

export const NOTIFICATIONS_TABLES = [
  // Opening one locks it, so a deletion beside it is waited out.
  {
    table: notifications,
    tenancy: "person",
    owner: notifications.userId,
    lockRank: 5,
    unkeyed: [
      {
        column: notifications.broadcastId,
        reason:
          "broadcasts depends on this module, never the other way, and a broadcast is never deleted",
      },
    ],
  },
  { table: notificationPreferences, tenancy: "person", owner: notificationPreferences.userId },
  // A change of a person's choices locks their row against its revision.
  {
    table: notificationSettings,
    tenancy: "person",
    owner: notificationSettings.userId,
    lockRank: 5,
  },
  // The drain claims its rows, skipping those another holds.
  {
    table: notificationDeliveries,
    tenancy: "person",
    owner: notificationDeliveries.notificationId,
    lockRank: 5,
  },
  // A callback's record, owned by no person.
  { table: notificationEmailEvents, tenancy: "global" },
  {
    table: devices,
    tenancy: "person",
    owner: devices.userId,
    unkeyed: [
      {
        column: devices.installationId,
        reason:
          "the phone's own installation id, which no table of ours holds; the row cascades with its person",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
