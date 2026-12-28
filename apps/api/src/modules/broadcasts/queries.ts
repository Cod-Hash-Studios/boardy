import { DEFAULT_LOCALE, LOCALES } from "@app/types";
import { GUEST_ROLE } from "@app/types/modules/auth/enums";
import { and, count, eq, gt, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { newestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { bumpRevision } from "../../db/revision";
import { member, organization, user } from "../../db/schema/auth";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  liveOrganization,
  locked,
  unscoped,
} from "../../db/tenant";
import { broadcasts } from "./schema";

declare module "../../db/tenant" {
  interface CrossTenantReasons {
    "broadcast-recipients": {
      kind: "platform";
      why: "a platform admin's broadcast reaches every account, an organization's members or a segment's people, a batch at a time in order of id: read across organizations by the platform admin's route and the fan-out alone";
    };
  }
  interface GrantReasons {
    "broadcast-target": "a broadcast to an organization's members writes their notifications under that organization, which the broadcast's row names and this statement found not deleted";
  }
}

export type BroadcastRow = typeof broadcasts.$inferSelect;
export type NewBroadcast = typeof broadcasts.$inferInsert;

const HISTORY = newestFirst(broadcasts.createdAt, broadcasts.position);

export async function insertBroadcast(
  values: NewBroadcast,
  tx: Executor = executor(),
): Promise<BroadcastRow> {
  return one(tx.insert(broadcasts).values(values).returning(), "an insert answers its row");
}

export async function findBroadcast(
  id: string,
  tx: Executor = executor(),
): Promise<BroadcastRow | null> {
  return oneOrNull(
    tx
      .select()
      .from(broadcasts)
      // A platform table, with no organization's rows.
      .where(unscoped(broadcasts, eq(broadcasts.id, id)))
      .limit(1),
  );
}

export async function lockBroadcast(
  id: string,
  tx: Executor = executor(),
): Promise<BroadcastRow | null> {
  return oneOrNull(
    locked(
      broadcasts,
      tx
        .select()
        .from(broadcasts)
        .where(unscoped(broadcasts, eq(broadcasts.id, id)))
        .limit(1),
    ),
  );
}

export async function updateBroadcastRow(
  id: string,
  set: Partial<Omit<NewBroadcast, "id" | "revision">>,
  tx: Executor = executor(),
): Promise<BroadcastRow> {
  return one(
    tx
      .update(broadcasts)
      .set({ ...set, revision: bumpRevision(broadcasts.revision) })
      .where(unscoped(broadcasts, eq(broadcasts.id, id)))
      .returning(),
    "the locked broadcast was written",
  );
}

export async function listBroadcastRows(
  input: { after: string[] | null; take: number },
  tx: Executor = executor(),
) {
  const rows = await tx
    .select({ row: broadcasts, at: HISTORY.keys.at, sequence: HISTORY.keys.sequence })
    .from(broadcasts)
    .where(unscoped(broadcasts, HISTORY.after(input.after)))
    .orderBy(...HISTORY.orderBy)
    .limit(input.take);
  return rows.map(({ row, at, sequence }) => ({ ...row, keys: { at, sequence } }));
}

/** Compares with the API's clock, which `send_at` was written from, not the database's. */
export async function dueBroadcastIds(now: Date, tx: Executor = executor()): Promise<string[]> {
  const rows = await tx
    .select({ id: broadcasts.id })
    .from(broadcasts)
    .where(
      unscoped(
        broadcasts,
        or(
          and(eq(broadcasts.status, "scheduled"), lte(broadcasts.sendAt, now)),
          eq(broadcasts.status, "sending"),
        ),
      ),
    )
    .orderBy(broadcasts.position);
  return rows.map((row) => row.id);
}

export async function wordsOf(ids: readonly string[], tx: Executor = executor()) {
  if (ids.length === 0) return [];
  return tx
    .select({
      id: broadcasts.id,
      copy: broadcasts.copy,
      link: broadcasts.link,
      targetOrganizationId: broadcasts.targetOrganizationId,
    })
    .from(broadcasts)
    .where(unscoped(broadcasts, inArray(broadcasts.id, [...ids])));
}

export async function unfrozenAmong(
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .select({ id: broadcasts.id })
    .from(broadcasts)
    .where(unscoped(broadcasts, inArray(broadcasts.id, [...ids]), isNull(broadcasts.totals)));
  return rows.map((row) => row.id);
}

/** Not banned now, and not a guest. */
const reachable = () =>
  and(or(eq(user.banned, false), lte(user.banExpires, sql`now()`)), eq(user.isAnonymous, false));

/** A stored language the product no longer speaks reads as the default's, so the default reaches it. */
const inLocales = (locales: readonly string[]) =>
  locales.length === 0
    ? undefined
    : locales.includes(DEFAULT_LOCALE)
      ? or(inArray(user.locale, [...locales]), notInArray(user.locale, [...LOCALES]))
      : inArray(user.locale, [...locales]);

export interface Audience {
  kind: "everyone" | "organization" | "person" | "segment";
  organizationId: string | null;
  userId: string | null;
  locales: readonly string[];
}

/** For every kind but `segment`, in order of id. */
export async function nextRecipients(
  audience: Audience,
  after: string | null,
  limit: number,
  tx: Executor = executor(),
): Promise<string[]> {
  const page = and(
    reachable(),
    inLocales(audience.locales),
    after ? gt(user.id, after) : undefined,
  );
  if (audience.kind === "person") {
    if (!audience.userId) return [];
    const rows = await tx
      .select({ id: user.id })
      .from(user)
      .where(crossTenant("broadcast-recipients", page, eq(user.id, audience.userId)))
      .limit(1);
    return rows.map((row) => row.id);
  }
  if (audience.kind === "organization") {
    if (!audience.organizationId) return [];
    const rows = await tx
      .select({ id: user.id })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(
        crossTenant(
          "broadcast-recipients",
          page,
          eq(member.organizationId, audience.organizationId),
          // A guest is no member of the organization it was shared from (decision 0027).
          ne(member.role, GUEST_ROLE),
          liveOrganization(audience.organizationId),
        ),
      )
      .orderBy(user.id)
      .limit(limit);
    return rows.map((row) => row.id);
  }
  const rows = await tx
    .select({ id: user.id })
    .from(user)
    .where(crossTenant("broadcast-recipients", page))
    .orderBy(user.id)
    .limit(limit);
  return rows.map((row) => row.id);
}

export async function reachableAmong(
  ids: readonly string[],
  locales: readonly string[],
  tx: Executor = executor(),
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .select({ id: user.id })
    .from(user)
    .where(
      crossTenant(
        "broadcast-recipients",
        reachable(),
        inLocales(locales),
        inArray(user.id, [...ids]),
      ),
    )
    .orderBy(user.id);
  return rows.map((row) => row.id);
}

/**
 * Locks accounts before the broadcast's row, the same order an account's
 * deletion takes, so the two wait instead of deadlocking. Recipients are not
 * locked: inserts take only a key-share lock, which never blocks a sign-in.
 */
export async function lockNamedAccounts(
  ids: readonly (string | null)[],
  tx: Executor = executor(),
): Promise<void> {
  const named = [...new Set(ids.filter((id): id is string => id !== null))];
  if (named.length === 0) return;
  await locked(
    user,
    tx
      .select({ id: user.id })
      .from(user)
      .where(crossTenant("broadcast-recipients", inArray(user.id, named)))
      .orderBy(user.id),
  );
}

export async function audienceByLocale(
  audience: Audience,
  tx: Executor = executor(),
): Promise<{ locale: string; count: number }[]> {
  const where = and(reachable(), inLocales(audience.locales));
  if (audience.kind === "person")
    return audience.userId
      ? tx
          .select({ locale: user.locale, count: count() })
          .from(user)
          .where(crossTenant("broadcast-recipients", where, eq(user.id, audience.userId)))
          .groupBy(user.locale)
      : [];
  if (audience.kind === "organization")
    return audience.organizationId
      ? tx
          .select({ locale: user.locale, count: count() })
          .from(member)
          .innerJoin(user, eq(user.id, member.userId))
          .where(
            crossTenant(
              "broadcast-recipients",
              where,
              eq(member.organizationId, audience.organizationId),
              ne(member.role, GUEST_ROLE),
              liveOrganization(audience.organizationId),
            ),
          )
          .groupBy(user.locale)
      : [];
  return tx
    .select({ locale: user.locale, count: count() })
    .from(user)
    .where(crossTenant("broadcast-recipients", where))
    .groupBy(user.locale);
}

export async function segmentByLocale(
  ids: readonly string[],
  locales: readonly string[],
  tx: Executor = executor(),
): Promise<{ locale: string; count: number }[]> {
  if (ids.length === 0) return [];
  return tx
    .select({ locale: user.locale, count: count() })
    .from(user)
    .where(
      crossTenant(
        "broadcast-recipients",
        reachable(),
        inLocales(locales),
        inArray(user.id, [...ids]),
      ),
    )
    .groupBy(user.locale);
}

export async function personExists(userId: string, tx: Executor = executor()): Promise<boolean> {
  const rows = await tx
    .select({ id: user.id })
    .from(user)
    .where(unscoped(user, eq(user.id, userId)))
    .limit(1);
  return rows.length > 0;
}

/** `null` once the organization is deleted or being deleted. */
export async function targetGrant(
  organizationId: string,
  tx: Executor = executor(),
): Promise<Grant | null> {
  const rows = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(
      unscoped(organization, eq(organization.id, organizationId), liveOrganization(organizationId)),
    )
    .limit(1);
  const found = rows[0];
  return found ? grantAccess(found.id, "broadcast-target") : null;
}

/** The email stands in for an empty name. */
export async function labelsOf(
  ids: readonly (string | null)[],
  tx: Executor = executor(),
): Promise<Map<string, string>> {
  const named = [...new Set(ids.filter((id): id is string => id !== null))];
  if (named.length === 0) return new Map();
  const rows = await tx
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(unscoped(user, inArray(user.id, named)));
  return new Map(rows.map((row) => [row.id, row.name.trim() || row.email]));
}
