import { eq, sql } from "drizzle-orm";
import { user } from "../../../db/schema/auth";
import { type Executor, executor, unscoped } from "../../../db/tenant";
import { notificationSettings } from "../schema";

/**
 * Not a choice, so the revision does not move. Written only if `email` is
 * the person's current address, so a late bounce for an old address does nothing.
 */
export async function stopEmail(
  userId: string,
  email: string,
  tx: Executor = executor(),
): Promise<void> {
  // Raw SQL: Drizzle's insert-from-select needs every column in order.
  await tx.execute(sql`
    insert into ${notificationSettings} (${sql.identifier("user_id")}, ${sql.identifier("stopped_email")})
    select ${user.id}, lower(${user.email}) from ${user}
    where ${unscoped(user, eq(user.id, userId), sql`lower(${user.email}) = lower(${email})`)}
    on conflict (${sql.identifier("user_id")}) do update set ${sql.identifier("stopped_email")} = excluded.${sql.identifier("stopped_email")}`);
}

/** A stop on a former address does not count. */
export async function isEmailStopped(userId: string, tx: Executor = executor()): Promise<boolean> {
  const rows = await tx
    .select({ userId: notificationSettings.userId })
    .from(notificationSettings)
    .innerJoin(user, eq(user.id, notificationSettings.userId))
    .where(
      unscoped(
        notificationSettings,
        eq(notificationSettings.userId, userId),
        sql`${notificationSettings.stoppedEmail} = lower(${user.email})`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** If the provider still refuses the address, its next report stops it again. */
export async function resumeEmailOf(userId: string, tx: Executor = executor()): Promise<void> {
  await tx
    .update(notificationSettings)
    .set({ stoppedEmail: null })
    .where(unscoped(notificationSettings, eq(notificationSettings.userId, userId)));
}
