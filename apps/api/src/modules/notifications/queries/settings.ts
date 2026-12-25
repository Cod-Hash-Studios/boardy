import type { NotificationChannel } from "@app/types/modules/notifications/enums";
import { eq, inArray } from "drizzle-orm";
import { one, oneOrNull } from "../../../db/returning";
import { bumpRevision } from "../../../db/revision";
import { type Executor, executor, locked, unscoped } from "../../../db/tenant";
import { notificationPreferences, notificationSettings } from "../schema";

/** Absent for a person who kept the default. */
export async function choicesFor(
  type: string,
  channel: NotificationChannel,
  userIds: readonly string[],
  tx: Executor = executor(),
): Promise<Map<string, boolean>> {
  if (userIds.length === 0) return new Map();
  const rows = await tx
    .select({ userId: notificationPreferences.userId, enabled: notificationPreferences.enabled })
    .from(notificationPreferences)
    .where(
      unscoped(
        notificationPreferences,
        eq(notificationPreferences.type, type),
        eq(notificationPreferences.channel, channel),
        inArray(notificationPreferences.userId, [...userIds]),
      ),
    );
  return new Map(rows.map((row) => [row.userId, row.enabled]));
}

export async function listChoices(
  userId: string,
  tx: Executor = executor(),
): Promise<{ type: string; channel: NotificationChannel; enabled: boolean }[]> {
  return tx
    .select({
      type: notificationPreferences.type,
      channel: notificationPreferences.channel,
      enabled: notificationPreferences.enabled,
    })
    .from(notificationPreferences)
    .where(unscoped(notificationPreferences, eq(notificationPreferences.userId, userId)));
}

const SETTING_COLUMNS = {
  timeZone: notificationSettings.timeZone,
  quietFrom: notificationSettings.quietFrom,
  quietTo: notificationSettings.quietTo,
  revision: notificationSettings.revision,
};

export type SettingRow = {
  timeZone: string | null;
  quietFrom: number | null;
  quietTo: number | null;
  revision: number;
};

export async function findStoppedEmail(
  userId: string,
  tx: Executor = executor(),
): Promise<string | null> {
  const rows = await tx
    .select({ stoppedEmail: notificationSettings.stoppedEmail })
    .from(notificationSettings)
    .where(unscoped(notificationSettings, eq(notificationSettings.userId, userId)))
    .limit(1);
  return rows[0]?.stoppedEmail ?? null;
}

export async function findSettings(
  userId: string,
  tx: Executor = executor(),
): Promise<SettingRow | null> {
  return oneOrNull(
    tx
      .select(SETTING_COLUMNS)
      .from(notificationSettings)
      .where(unscoped(notificationSettings, eq(notificationSettings.userId, userId)))
      .limit(1),
  );
}

/** Inserts the default row first, so there is always a row to lock. */
export async function lockSettings(userId: string, tx: Executor = executor()): Promise<SettingRow> {
  await tx.insert(notificationSettings).values({ userId }).onConflictDoNothing();
  return one(
    locked(
      notificationSettings,
      tx
        .select(SETTING_COLUMNS)
        .from(notificationSettings)
        .where(unscoped(notificationSettings, eq(notificationSettings.userId, userId)))
        .limit(1),
    ),
    "the settings row was just written",
  );
}

/** The caller must hold the row locked. */
export async function updateSettings(
  userId: string,
  values: Partial<Omit<SettingRow, "revision">>,
  tx: Executor = executor(),
): Promise<SettingRow> {
  return one(
    tx
      .update(notificationSettings)
      .set({ ...values, revision: bumpRevision(notificationSettings.revision) })
      .where(unscoped(notificationSettings, eq(notificationSettings.userId, userId)))
      .returning(SETTING_COLUMNS),
    "the locked settings row was not written",
  );
}

/** Only choices that differ from the default are stored. */
export async function writeChoice(
  userId: string,
  choice: { type: string; channel: NotificationChannel; enabled: boolean; isDefault: boolean },
  tx: Executor = executor(),
): Promise<void> {
  const key = unscoped(
    notificationPreferences,
    eq(notificationPreferences.userId, userId),
    eq(notificationPreferences.type, choice.type),
    eq(notificationPreferences.channel, choice.channel),
  );
  if (choice.isDefault) {
    await tx.delete(notificationPreferences).where(key);
    return;
  }
  await tx
    .insert(notificationPreferences)
    .values({ userId, type: choice.type, channel: choice.channel, enabled: choice.enabled })
    .onConflictDoUpdate({
      target: [
        notificationPreferences.userId,
        notificationPreferences.type,
        notificationPreferences.channel,
      ],
      set: { enabled: choice.enabled },
    });
}
