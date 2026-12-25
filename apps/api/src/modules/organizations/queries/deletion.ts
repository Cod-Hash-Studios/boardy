import { asc, eq, getTableName, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { type Age, olderThan } from "../../../db/age";
import { type BatchOptions, batchOptions, type Drained, drain } from "../../../db/batch";
import { oldestFirst } from "../../../db/keyset";
import { rawRows } from "../../../db/returning";
import { invitation, member, organization, session } from "../../../db/schema/auth";
import { crossTenant, type Executor, executor, type Tx, unscoped } from "../../../db/tenant";

// An organization's deletion: marked deleted, its rows purged, then the organization.

declare module "../../../db/tenant" {
  interface CrossTenantReasons {
    "organization-marking": {
      kind: "deletion";
      why: "a deletion makes the organizations it marked deleted no one's at once: the members and invitations of those ids, in one statement each, whatever their count";
    };
    "memberless-organizations": {
      kind: "deletion";
      why: "db:cleanup deletes the organizations no one is a member of any more, in every organization: it reads their ids only, and deletes each through the deletion a request makes";
    };
    "organization-purge": {
      kind: "deletion";
      why: "the worker purges the organizations whose deletion was asked for, in every organization: it finds them by their tombstone, and each purge is scoped to one";
    };
  }
}

/** Better Auth's leave or removal, outside our locks, can leave an organization with no member. */
export async function memberlessOrganizationIds(
  createdBefore: Date,
  limit: number,
  { among, tx = executor() }: { among?: string[]; tx?: Executor } = {},
): Promise<string[]> {
  const rows = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(
      crossTenant(
        "memberless-organizations",
        isNull(organization.deletedAt),
        lt(organization.createdAt, createdBefore),
        among ? inArray(organization.id, among) : undefined,
        sql`not exists (select 1 from ${member} m where m.organization_id = ${organization.id})`,
      ),
    )
    .orderBy(asc(organization.id))
    .limit(limit);
  return rows.map((row) => row.id);
}

/**
 * Also deletes members and invitations and clears active sessions, in the same transaction.
 * Other rows wait for the purge. Only `markDeleted` calls it.
 */
export async function markOrganizationsDeleted(ids: string[], tx: Tx) {
  if (ids.length === 0) return [];
  const marked = await tx
    .update(organization)
    .set({ deletedAt: sql`now()` })
    .where(unscoped(organization, inArray(organization.id, ids), isNull(organization.deletedAt)))
    .returning({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      logo: organization.logo,
      metadata: organization.metadata,
      createdAt: organization.createdAt,
    });
  if (marked.length === 0) return marked;
  // Three statements whatever the count, since the cleanup marks a batch at once.
  const markedIds = marked.map((row) => row.id);
  await tx
    .delete(member)
    .where(crossTenant("organization-marking", inArray(member.organizationId, markedIds)));
  await tx
    .delete(invitation)
    .where(crossTenant("organization-marking", inArray(invitation.organizationId, markedIds)));
  await tx
    .update(session)
    .set({ activeOrganizationId: null })
    .where(unscoped(session, inArray(session.activeOrganizationId, markedIds)));
  return marked;
}

export const PURGE_RETRY_AFTER: Age = { hours: 1 };

/** Oldest first, skipping those whose last purge failed within `PURGE_RETRY_AFTER`. */
export async function deletedOrganizationIds(
  limit: number,
  tx: Executor = executor(),
): Promise<string[]> {
  const rows = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(
      crossTenant(
        "organization-purge",
        isNotNull(organization.deletedAt),
        or(
          isNull(organization.purgeFailedAt),
          olderThan(organization.purgeFailedAt, PURGE_RETRY_AFTER),
        ),
      ),
    )
    .orderBy(...oldestFirst(organization.deletedAt, organization.id))
    .limit(limit);
  return rows.map((row) => row.id);
}

export interface OwnedTable {
  schema: string;
  table: string;
  column: string;
}

/**
 * Read from the catalogue (cascading foreign keys), so a table a fork adds is purged without being named here.
 * Ordered so a table goes before the tables it references, since a non-cascading key would refuse the delete.
 * A table the application may not delete from (an append-only ledger) is left to the organization's own
 * cascade, which runs as the table's owner.
 */
export async function tablesOwnedByOrganizations(tx: Executor = executor()): Promise<OwnedTable[]> {
  const owned = rawRows<OwnedTable>(
    await tx.execute(sql`
      select n.nspname as "schema", t.relname as "table", a.attname as "column"
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f'
        and c.confrelid = ${getTableName(organization)}::regclass
        and c.confdeltype = 'c'
        and cardinality(c.conkey) = 1
        and has_table_privilege(t.oid, 'DELETE')
      order by n.nspname, t.relname, a.attname
    `),
  );
  const references = rawRows<{ from: string; to: string }>(
    await tx.execute(sql`
      select distinct
        quote_ident(fn.nspname) || '.' || quote_ident(f.relname) as "from",
        quote_ident(tn.nspname) || '.' || quote_ident(t.relname) as "to"
      from pg_constraint c
      join pg_class f on f.oid = c.conrelid
      join pg_namespace fn on fn.oid = f.relnamespace
      join pg_class t on t.oid = c.confrelid
      join pg_namespace tn on tn.oid = t.relnamespace
      where c.contype = 'f' and c.conrelid <> c.confrelid
    `),
  );
  return inPurgeOrder(owned, references);
}

/** A cycle of references is broken where the walk meets it, so its purge fails and is reported. */
export function inPurgeOrder(
  owned: OwnedTable[],
  references: { from: string; to: string }[],
): OwnedTable[] {
  const key = (table: OwnedTable) => `${quoteIdent(table.schema)}.${quoteIdent(table.table)}`;
  const keys = new Set(owned.map(key));
  const referencedBy = new Map<string, string[]>();
  for (const { from, to } of references) {
    if (!keys.has(from) || !keys.has(to)) continue;
    referencedBy.set(to, [...(referencedBy.get(to) ?? []), from]);
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  const visit = (table: string) => {
    if (seen.has(table)) return;
    seen.add(table);
    for (const child of referencedBy.get(table) ?? []) visit(child);
    ordered.push(table);
  };
  for (const table of owned) visit(key(table));
  const position = new Map(ordered.map((table, index) => [table, index]));
  return [...owned].sort((a, b) => (position.get(key(a)) ?? 0) - (position.get(key(b)) ?? 0));
}

/** Must match `quote_ident()`, whose output the references are keyed by. */
function quoteIdent(name: string): string {
  return /^[a-z_][a-z0-9_$]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`;
}

/** Each batch commits on its own. A table past `maxBatches` is drained further by a later run. */
export function purgeOrganizationRows(
  organizationId: string,
  owned: OwnedTable,
  options: BatchOptions = {},
  maxBatches?: number,
): Promise<Drained> {
  const { tx, batchSize } = batchOptions(options);
  const target = sql`${sql.identifier(owned.schema)}.${sql.identifier(owned.table)}`;
  return drain({
    label: `${owned.table} of a purged organization`,
    consumes: true,
    maxBatches,
    batchSize,
    page: async () =>
      rawRows(
        await tx.execute(sql`
        delete from ${target}
        where ctid = any(array(
          select ctid from ${target}
          where ${sql.identifier(owned.column)} = ${organizationId}
          limit ${batchSize}
        ))
        returning 1
      `),
      ),
  });
}

export async function markPurgeFailed(id: string, tx: Executor = executor()): Promise<void> {
  await tx
    .update(organization)
    .set({ purgeFailedAt: sql`now()` })
    .where(crossTenant("organization-purge", eq(organization.id, id)));
}

/** Only an organization marked deleted. What is left of its rows cascades. */
export async function deleteDeletedOrganization(
  id: string,
  tx: Executor = executor(),
): Promise<boolean> {
  const deleted = await tx
    .delete(organization)
    .where(unscoped(organization, eq(organization.id, id), isNotNull(organization.deletedAt)))
    .returning({ id: organization.id });
  return deleted.length > 0;
}
