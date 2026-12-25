import { LIMITS } from "@app/types";
import { before, DAY, HOUR } from "@app/utils/time";
import { BATCH_SIZE, drain, type MaintenanceTask, rowsRead } from "../../db/batch";
import { withTransaction } from "../../db/tenant";
import { type AuditActor, recordAudits } from "../audit";
import {
  deleteInvitationsSettledBefore,
  expireInvitationBatch,
  memberlessOrganizationIds,
} from "./queries";
import { markDeleted } from "./service";

const CLEANUP: AuditActor = { kind: "job", job: "cleanup" };

// Better Auth writes an organization before its creator's membership, so a new one is briefly memberless.
const MEMBERLESS_AFTER = HOUR;

/**
 * Expired invitations commit with their audit entries, so an expiry is never unrecorded.
 * Settled invitations are deleted after their retention, since each holds an address.
 * Memberless organizations are deleted: Better Auth's leave and removal skip our locks and can leave them.
 * Each batch is checked again under the lock, so one someone joined meanwhile stays.
 */
export function organizationsMaintenance(now: Date, batchSize = BATCH_SIZE): MaintenanceTask[] {
  const memberlessBefore = before(now, MEMBERLESS_AFTER);
  return [
    {
      label: "invitations expired",
      run: () =>
        drain({
          label: "invitations expired",
          consumes: true,
          batchSize,
          page: () =>
            withTransaction(async (tx) => {
              const expired = await expireInvitationBatch(now, batchSize, tx);
              await recordAudits(
                expired.map((row) => ({
                  grant: row.grant,
                  action: "member.invitation_expired" as const,
                  actor: CLEANUP,
                  targetType: "invitation" as const,
                  targetId: row.id,
                  metadata: { email: row.email },
                })),
                tx,
              );
              return expired;
            }),
        }).then(rowsRead),
    },
    {
      label: "invitations deleted",
      run: (tx) =>
        deleteInvitationsSettledBefore(before(now, LIMITS.invitationRetentionDays * DAY), {
          tx,
          batchSize,
        }),
    },
    {
      label: "member-less organizations deleted",
      run: () =>
        drain({
          label: "member-less organizations deleted",
          consumes: true,
          batchSize,
          page: () =>
            withTransaction(async (tx) =>
              markDeleted(
                await memberlessOrganizationIds(memberlessBefore, batchSize, { tx }),
                tx,
                (live) =>
                  memberlessOrganizationIds(memberlessBefore, batchSize, { among: live, tx }),
              ),
            ),
        }).then(rowsRead),
    },
  ];
}
