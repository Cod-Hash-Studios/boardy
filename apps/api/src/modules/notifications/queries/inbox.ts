import type { NotificationParamsJson } from "@app/types";
import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { type Age, olderThan } from "../../../db/age";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../../db/batch";
import { newestFirst } from "../../../db/keyset";
import { oneOrNull } from "../../../db/returning";
import { member, user } from "../../../db/schema/auth";
import { type Executor, executor, liveOrganization, locked, unscoped } from "../../../db/tenant";
import { notifications } from "../schema";

import { memberNow, NOTIFICATION_COLUMNS } from "./shared";

/*
 * Every row is a person's own, so statements are `unscoped()` and filter on
 * the person. Memberships are read from Better Auth's `member`, never written.
 */

export async function membersAmong(
  organizationId: string,
  userIds: readonly string[],
  tx: Executor = executor(),
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await tx
    .select({ userId: member.userId })
    .from(member)
    .where(
      unscoped(
        member,
        eq(member.organizationId, organizationId),
        inArray(member.userId, [...userIds]),
        liveOrganization(member.organizationId),
      ),
    );
  return new Set(rows.map((row) => row.userId));
}

export interface NewNotification {
  userId: string;
  organizationId: string | null;
  type: string;
  params: NotificationParamsJson;
  dedupeKey: string | null;
  inInbox: boolean;
  /** `null` or absent outside a broadcast, a test send included. */
  broadcastId?: string | null;
  /** A broadcast's test send ignores the admin's choices. */
  ignoresChoices?: boolean;
}

/** A repeat `(user, type, dedupe key)` is skipped and its id not returned. */
export async function insertNotifications(
  rows: readonly NewNotification[],
  tx: Executor = executor(),
): Promise<string[]> {
  if (rows.length === 0) return [];
  const written = await tx
    .insert(notifications)
    .values([...rows])
    .onConflictDoNothing()
    .returning({ id: notifications.id });
  return written.map((row) => row.id);
}

/**
 * The membership join is what hides a former organization's rows, since the
 * cleanup after a removal is best-effort.
 */
function inInboxOf(userId: string, tx: Executor) {
  return and(ownNow(userId, tx), eq(notifications.inInbox, true));
}

function ownNow(userId: string, tx: Executor) {
  return unscoped(
    notifications,
    eq(notifications.userId, userId),
    or(isNull(notifications.organizationId), memberNow(tx)),
  );
}

const INBOX = newestFirst(notifications.createdAt, notifications.position);

export type NotificationRow = {
  id: string;
  userId: string;
  organizationId: string | null;
  type: string;
  params: NotificationParamsJson;
  readAt: Date | null;
  createdAt: Date;
};

export async function listInboxRows(
  input: { userId: string; unread: boolean; after: string[] | null; take: number },
  tx: Executor = executor(),
): Promise<(NotificationRow & { keys: { at: string; sequence: string } })[]> {
  const rows = await tx
    .select({ ...NOTIFICATION_COLUMNS, at: INBOX.keys.at, sequence: INBOX.keys.sequence })
    .from(notifications)
    .where(
      and(
        inInboxOf(input.userId, tx),
        input.unread ? isNull(notifications.readAt) : undefined,
        INBOX.after(input.after),
      ),
    )
    .orderBy(...INBOX.orderBy)
    .limit(input.take);
  return rows.map(({ at, sequence, ...row }) => ({ ...row, keys: { at, sequence } }));
}

/** Not limited to the inbox: an opened push is the person's whatever their in-app choice. */
export async function lockOwnRow(
  userId: string,
  id: string,
  tx: Executor = executor(),
): Promise<NotificationRow | null> {
  return oneOrNull(
    locked(
      notifications,
      tx
        .select(NOTIFICATION_COLUMNS)
        .from(notifications)
        .where(and(ownNow(userId, tx), eq(notifications.id, id)))
        .limit(1),
    ),
  );
}

export async function markRead(
  userId: string,
  // `before: null`: every row there is now, by the database's own clock. The server's, a
  // millisecond wide, would miss a row written in the same millisecond, kept to the microsecond.
  which: { ids: readonly string[] } | { before: Date | null },
  tx: Executor = executor(),
): Promise<number> {
  const rows = await tx
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(
      unscoped(
        notifications,
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
        "ids" in which
          ? inArray(notifications.id, [...which.ids])
          : lte(notifications.createdAt, which.before ?? sql`now()`),
      ),
    )
    .returning({ id: notifications.id });
  return rows.length;
}

/** Best-effort: the inbox's join hides these rows anyway. */
export async function deleteOrganizationRowsOf(
  userId: string,
  organizationId: string,
  tx: Executor = executor(),
): Promise<number> {
  const rows = await tx
    .delete(notifications)
    .where(
      unscoped(
        notifications,
        eq(notifications.userId, userId),
        eq(notifications.organizationId, organizationId),
      ),
    )
    .returning({ id: notifications.id });
  return rows.length;
}

/** Deliveries go with them by cascade. */
export function deleteNotificationsOlderThan(
  age: Age,
  options: BatchOptions = {},
): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteNotificationsOlderThan",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(notifications)
        .where(
          unscoped(
            notifications,
            inArray(
              notifications.id,
              tx
                .select({ id: notifications.id })
                .from(notifications)
                .where(olderThan(notifications.createdAt, age))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: notifications.id }),
  }).then(rowsRead);
}

/** An unsubscribe token outlives the account it names. */
export async function accountExists(userId: string, tx: Executor = executor()): Promise<boolean> {
  const rows = await tx
    .select({ id: user.id })
    .from(user)
    .where(unscoped(user, eq(user.id, userId)))
    .limit(1);
  return rows.length > 0;
}
