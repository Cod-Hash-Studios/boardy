import { DAY } from "@app/utils/time";
import { reportError } from "../../common/observability";
import { BATCH_SIZE, drain, type MaintenanceTask, rowsRead } from "../../db/batch";
import { eraseAccount } from "./erasure";
import {
  abandonedGuests,
  deleteSessionsExpiredBefore,
  deleteVerificationsExpiredBefore,
} from "./queries";

// A day, so a guest account being opened right now is never taken.
const GUEST_GRACE = DAY;

/** Better Auth never removes expired sessions and codes. Abandoned guests are erased as any account. */
export function authMaintenance(now: Date, batchSize = BATCH_SIZE): MaintenanceTask[] {
  return [
    { label: "sessions", run: (tx) => deleteSessionsExpiredBefore(now, { tx, batchSize }) },
    {
      label: "verifications",
      run: (tx) => deleteVerificationsExpiredBefore(now, { tx, batchSize }),
    },
    {
      label: "abandoned guests",
      // Each in a transaction of its own: one that cannot be erased stops no other.
      run: () =>
        drain<{ id: string; email: string }, string>({
          label: "abandonedGuests",
          batchSize,
          page: (afterId) =>
            abandonedGuests(new Date(now.getTime() - GUEST_GRACE), afterId, batchSize),
          cursorOf: (row) => row.id,
          each: (guest) =>
            eraseAccount(guest, null).catch((error: unknown) => {
              // Rolled back whole, and tried again by the next run.
              reportError("a guest's abandoned account was not erased", error, {
                userId: guest.id,
              });
            }),
        }).then(rowsRead),
    },
  ];
}
