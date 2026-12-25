import type postgres from "postgres";
import { JOBS_SCHEMA } from "../integrations/pg-boss";

/**
 * Grants a separate application role rows, sequences, the migration journal
 * and the queue's tables, but no ownership. A bug or an injection then cannot
 * drop a table or rewrite the audit log. Granted each run, so new tables are covered.
 */
export async function grantApplication(owner: postgres.Sql, role: string): Promise<void> {
  const to = owner(role);
  await owner`grant usage on schema public to ${to}`;
  await owner`grant select, insert, update, delete on all tables in schema public to ${to}`;
  // Of an audit entry, only the two columns an erasure clears may change (`scrubAuditPersonalData`):
  // the grant lets the role write anything there, the action, the subject and the time stay as written.
  await owner`revoke update on audit_log from ${to}`;
  await owner`grant update (actor_label, metadata) on audit_log to ${to}`;
  // The AI ledger is append-only. The organization's cascade still runs, as the owner.
  await owner`revoke update, delete on ai_actions from ${to}`;
  await owner`grant usage, select on all sequences in schema public to ${to}`;
  await owner`grant usage on schema drizzle to ${to}`;
  await owner`grant select on all tables in schema drizzle to ${to}`;
  const queue = owner(JOBS_SCHEMA);
  await owner`grant usage on schema ${queue} to ${to}`;
  await owner`grant select, insert, update, delete on all tables in schema ${queue} to ${to}`;
  await owner`grant usage, select on all sequences in schema ${queue} to ${to}`;
  await owner`grant execute on all functions in schema ${queue} to ${to}`;
}

/** The role a connection string names, decoded. */
export function roleOf(url: string): string {
  return decodeURIComponent(new URL(url).username);
}

/**
 * What the connected role could do beyond rows: a superuser bypasses every grant, and a role that
 * owns a table, or may act as its owner, can drop or rewrite it. Read from the catalog, so it holds
 * whatever the URLs say: one role for both, or a provider whose default user owns everything.
 */
export async function schemaPowersOf(
  sql: postgres.Sql,
): Promise<{ superuser: boolean; owns: string[] }> {
  const [role] = await sql<{ superuser: boolean }[]>`
    select rolsuper as superuser from pg_roles where rolname = current_user`;
  const owned = await sql<{ name: string }[]>`
    select n.nspname || '.' || c.relname as name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', ${JOBS_SCHEMA}) and c.relkind in ('r', 'p')
      and pg_has_role(current_user, c.relowner, 'MEMBER')
    order by 1 limit 3`;
  return { superuser: role?.superuser ?? false, owns: owned.map(({ name }) => name) };
}

/** Why a process serving people must not run as this role, or `null`. */
export function schemaPowerProblem(powers: { superuser: boolean; owns: string[] }): string | null {
  if (powers.superuser)
    return "DATABASE_URL connects as a superuser, which no grant binds. Give it a login role of its own, owner of nothing.";
  if (powers.owns.length > 0)
    return `DATABASE_URL's role owns, or may act as the owner of, ${powers.owns.join(", ")}: it could drop or rewrite them. Give it a login role of its own and the owner's to DATABASE_MIGRATION_URL.`;
  return null;
}
