import { and, eq, exists, sql } from "drizzle-orm";
import { member } from "../../../db/schema/auth";
import { type Executor, liveOrganization } from "../../../db/tenant";
import { notifications } from "../schema";

/* Not exported by `./index.ts`. */

export function memberNow(tx: Executor) {
  return exists(
    tx
      .select({ one: sql`1` })
      .from(member)
      .where(
        and(
          eq(member.userId, notifications.userId),
          eq(member.organizationId, notifications.organizationId),
          liveOrganization(member.organizationId),
        ),
      ),
  );
}

export const NOTIFICATION_COLUMNS = {
  id: notifications.id,
  userId: notifications.userId,
  organizationId: notifications.organizationId,
  type: notifications.type,
  params: notifications.params,
  readAt: notifications.readAt,
  createdAt: notifications.createdAt,
};
