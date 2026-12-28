import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { isPlatformAdmin } from "@app/utils/roles";
import { and, asc, eq, gt, inArray, isNull, like, lt, ne, notExists, or, sql } from "drizzle-orm";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../db/batch";
import { oneOrNull } from "../../db/returning";
import { account, session, user, verification } from "../../db/schema/auth";
import type { PersonRows } from "../../db/tables";
import { crossTenant, type Executor, executor, locked, unscoped } from "../../db/tenant";

/**
 * The few statements run outside Better Auth on its tables. They belong to a person or to no one,
 * never to an organization, hence `unscoped()`.
 */

export function deleteSessionsExpiredBefore(
  now: Date,
  options: BatchOptions = {},
): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteSessionsExpiredBefore",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(session)
        .where(
          unscoped(
            session,
            inArray(
              session.id,
              tx
                .select({ id: session.id })
                .from(session)
                .where(lt(session.expiresAt, now))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: session.id }),
  }).then(rowsRead);
}

/** Whether a person holds a session of the desktop app, which Electron's name tells, used since then. */
export async function usedDesktopSince(
  userId: string,
  since: Date,
  tx: Executor = executor(),
): Promise<boolean> {
  const found = await oneOrNull(
    tx
      .select({ id: session.id })
      .from(session)
      .where(
        unscoped(
          session,
          eq(session.userId, userId),
          isNull(session.impersonatedBy),
          like(session.userAgent, "%Macintosh%Electron/%"),
          gt(session.updatedAt, since),
          gt(session.expiresAt, new Date()),
        ),
      )
      .limit(1),
  );
  return found !== null;
}

export function deleteVerificationsExpiredBefore(
  now: Date,
  options: BatchOptions = {},
): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteVerificationsExpiredBefore",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(verification)
        .where(
          unscoped(
            verification,
            inArray(
              verification.id,
              tx
                .select({ id: verification.id })
                .from(verification)
                .where(lt(verification.expiresAt, now))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: verification.id }),
  }).then(rowsRead);
}

/** Sessions, sign-in methods and memberships cascade from the row. */
/** The onboarding's last step: the name the person gave, and the step done (ONB-01). `false` if it was done already. */
export async function finishOnboardingRow(
  userId: string,
  name: string,
  tx: Executor = executor(),
): Promise<boolean> {
  const rows = await tx
    .update(user)
    .set({ name, onboardedAt: new Date(), revision: sql`${user.revision} + 1` })
    .where(unscoped(user, eq(user.id, userId), sql`${user.onboardedAt} is null`))
    .returning({ id: user.id });
  return rows.length > 0;
}

/** The account's own row as the onboarding and the landing read it. */
export async function onboardingStateOf(userId: string, tx: Executor = executor()) {
  return oneOrNull(
    tx
      .select({
        email: user.email,
        name: user.name,
        onboardedAt: user.onboardedAt,
        emailVerified: user.emailVerified,
        lastOrganizationId: user.lastOrganizationId,
      })
      .from(user)
      .where(unscoped(user, eq(user.id, userId)))
      .limit(1),
  );
}

/** The session's active organization, set by the onboarding once it made or joined one. */
export async function setSessionOrganization(
  sessionId: string,
  organizationId: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(session)
    .set({ activeOrganizationId: organizationId })
    .where(unscoped(session, eq(session.id, sessionId)));
}

export async function setLastOrganization(
  userId: string,
  organizationId: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(user)
    .set({ lastOrganizationId: organizationId })
    .where(unscoped(user, eq(user.id, userId)));
}

export async function deleteUserRow(userId: string, tx: Executor = executor()): Promise<void> {
  await tx.delete(user).where(unscoped(user, eq(user.id, userId)));
}

export async function deleteSession(id: string, tx: Executor = executor()): Promise<void> {
  await tx.delete(session).where(unscoped(session, eq(session.id, id)));
}

export async function deleteOtherSessions(
  userId: string,
  keep: string | null,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .delete(session)
    .where(unscoped(session, eq(session.userId, userId), keep ? ne(session.id, keep) : undefined));
}

export async function findAccount(
  id: string,
  tx: Executor = executor(),
): Promise<{
  email: string;
  emailVerified: boolean;
  role: string;
  banned: boolean;
  banExpires: Date | null;
} | null> {
  return oneOrNull(
    tx
      .select({
        email: user.email,
        emailVerified: user.emailVerified,
        role: user.role,
        banned: user.banned,
        banExpires: user.banExpires,
      })
      .from(user)
      .where(unscoped(user, eq(user.id, id)))
      .limit(1),
  );
}

export async function findAccountByEmail(
  email: string,
  tx: Executor = executor(),
): Promise<{ id: string; name: string; role: string } | null> {
  return oneOrNull(
    tx
      .select({ id: user.id, name: user.name, role: user.role })
      .from(user)
      .where(unscoped(user, eq(sql`lower(${user.email})`, email.toLowerCase())))
      .limit(1),
  );
}

/** Locked in id order, so two acts that take an admin away count them one at a time. */
export async function lockPlatformAdmins(
  tx: Executor = executor(),
): Promise<{ id: string; role: string; banned: boolean; banExpires: Date | null }[]> {
  const rows = await locked(
    user,
    tx
      .select({ id: user.id, role: user.role, banned: user.banned, banExpires: user.banExpires })
      .from(user)
      // A rough SQL filter. `isPlatformAdmin` decides on the comma-joined role list.
      .where(unscoped(user, sql`position(${PLATFORM_ADMIN_ROLE} in ${user.role}) > 0`))
      .orderBy(asc(user.id)),
  );
  return rows.filter((row) => isPlatformAdmin(row.role));
}

/** A ban always carries its expiry: a stale one left on the row would count the account as not suspended. */
export type AccountStanding = { banned: true; banExpires: Date | null } | { role: string };

export async function setAccountStanding(
  userId: string,
  change: AccountStanding,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(user)
    .set(change)
    .where(unscoped(user, eq(user.id, userId)));
}

export async function lockGuest(
  userId: string,
  tx: Executor = executor(),
): Promise<{ id: string; isAnonymous: boolean; name: string } | null> {
  return oneOrNull(
    locked(
      user,
      tx
        .select({ id: user.id, isAnonymous: user.isAnonymous, name: user.name })
        .from(user)
        .where(unscoped(user, eq(user.id, userId)))
        .limit(1),
    ),
  );
}

export async function accountHolding(
  providerId: string,
  accountId: string,
  tx: Executor = executor(),
): Promise<{ userId: string } | null> {
  return oneOrNull(
    tx
      .select({ userId: account.userId })
      .from(account)
      .where(
        unscoped(account, eq(account.providerId, providerId), eq(account.accountId, accountId)),
      )
      .limit(1),
  );
}

export async function accountAt(
  email: string,
  tx: Executor = executor(),
): Promise<{ id: string } | null> {
  return oneOrNull(
    tx
      .select({ id: user.id })
      .from(user)
      .where(unscoped(user, eq(sql`lower(${user.email})`, email.toLowerCase())))
      .limit(1),
  );
}

/** Keyed as Better Auth keys one. No token is kept. */
export async function insertSignInMethod(
  values: { userId: string; providerId: string; accountId: string },
  tx: Executor = executor(),
): Promise<void> {
  await tx.insert(account).values(values);
}

export async function writeLinkedAddress(
  userId: string,
  change: { email: string; emailVerified: boolean; role: string; name?: string },
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(user)
    .set({ ...change, isAnonymous: false })
    .where(unscoped(user, eq(user.id, userId)));
}

/** Guests with no session left: no one can reach them any more. */
export function abandonedGuests(
  openedBefore: Date,
  afterId: string | null,
  limit: number,
  tx: Executor = executor(),
): Promise<{ id: string; email: string }[]> {
  return tx
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(
      unscoped(
        user,
        and(
          eq(user.isAnonymous, true),
          lt(user.createdAt, openedBefore),
          afterId ? gt(user.id, afterId) : undefined,
          notExists(tx.select({ one: sql`1` }).from(session).where(eq(session.userId, user.id))),
        ),
      ),
    )
    .orderBy(asc(user.id))
    .limit(limit);
}

/** Only the account the setup job flagged, not any account at that address. */
export async function reviewAccountAt(
  email: string,
  tx: Executor = executor(),
): Promise<string | null> {
  const row = await oneOrNull(
    tx
      .select({ id: user.id })
      .from(user)
      .where(unscoped(user, eq(user.email, email.toLowerCase()), eq(user.isReviewAccount, true)))
      .limit(1),
  );
  return row?.id ?? null;
}

/** One statement, so a job stopped half-way leaves no unflagged account it would then refuse as another's. */
export async function insertReviewAccount(
  email: string,
  tx: Executor = executor(),
): Promise<string | null> {
  const [row] = await tx
    .insert(user)
    .values({
      name: "App Review",
      email: email.toLowerCase(),
      emailVerified: true,
      isReviewAccount: true,
    })
    .returning({ id: user.id });
  return row?.id ?? null;
}

/** For a sign-in code, mailed before any session says who asks. */
export async function storedLocaleOf(
  email: string,
  tx: Executor = executor(),
): Promise<string | null> {
  const [row] = await tx
    .select({ locale: user.locale })
    .from(user)
    .where(unscoped(user, eq(user.email, email.toLowerCase())))
    .limit(1);
  return row?.locale ?? null;
}

/** `null` once deleted or expired. */
export async function heldSession(
  sessionId: string,
  now: Date,
  tx: Executor = executor(),
): Promise<{ userId: string } | null> {
  return oneOrNull(
    tx
      .select({ userId: session.userId })
      .from(session)
      .where(unscoped(session, and(eq(session.id, sessionId), gt(session.expiresAt, now))))
      .limit(1),
  );
}

declare module "../../db/tenant" {
  interface CrossTenantReasons {
    "person-access": {
      kind: "access";
      why: "an operator exports a person's own rows, in every organization, for their access request";
    };
  }
}

/** The person's rows of one table, each column by its database name. */
export async function personRowsOf(
  rows: PersonRows,
  userId: string,
  tx: Executor = executor(),
): Promise<Record<string, unknown>[]> {
  const theirs =
    rows.by === "person"
      ? or(...rows.holders.map((holder) => eq(holder, userId)))
      : inArray(
          rows.holder,
          tx
            .select({ id: rows.of.id })
            .from(rows.of.table)
            .where(crossTenant("person-access", eq(rows.of.person, userId))),
        );
  return tx
    .select(Object.fromEntries(rows.columns.map((column) => [column.name, column])))
    .from(rows.table)
    .where(crossTenant("person-access", theirs));
}
