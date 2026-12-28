import { type Column, getTableName, is } from "drizzle-orm";
import { type AnyPgColumn, getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { ACCESS_TABLES } from "../modules/access/tables";
import { AGENTS_TABLES } from "../modules/agents/tables";
import { AI_TABLES } from "../modules/ai/tables";
import { ARCHIVES_TABLES } from "../modules/archives/tables";
import { AUDIT_TABLES } from "../modules/audit/tables";
import { AUTH_TABLES } from "../modules/auth/tables";
import { BOARDS_TABLES } from "../modules/boards/tables";
import { BROADCASTS_TABLES } from "../modules/broadcasts/tables";
import { COMMENTS_TABLES } from "../modules/comments/tables";
import { DESIGN_TABLES } from "../modules/design/tables";
import { IDEMPOTENCY_TABLES } from "../modules/idempotency/tables";
import { LIVE_TABLES } from "../modules/live/tables";
import { NOTIFICATIONS_TABLES } from "../modules/notifications/tables";
import { PROJECTS_TABLES } from "../modules/projects/tables";
import { PROPOSALS_TABLES } from "../modules/proposals/tables";
import { RATE_LIMIT_TABLES } from "../modules/rate-limit/tables";
import { SCREENS_TABLES } from "../modules/screens/tables";
import { START_TABLES } from "../modules/start/tables";
import { STATS_TABLES } from "../modules/stats/tables";
import type { StoragePurpose } from "../modules/storage";
import { STORAGE_TABLES } from "../modules/storage/tables";
import { VERSIONS_TABLES } from "../modules/versions/tables";
import type * as schema from "./schema";
import { user } from "./schema/auth";
import { describedTables, type TableDescriptor } from "./table-descriptor";

/**
 * Every table of the schema, described once. A module adds its `tables.ts`
 * list here. A table left out does not compile, and a unit test checks the
 * list against the schema at run time.
 */
export const TABLES = describedTables({
  auth: AUTH_TABLES,
  ai: AI_TABLES,
  audit: AUDIT_TABLES,
  broadcasts: BROADCASTS_TABLES,
  idempotency: IDEMPOTENCY_TABLES,
  notifications: NOTIFICATIONS_TABLES,
  rateLimit: RATE_LIMIT_TABLES,
  stats: STATS_TABLES,
  storage: STORAGE_TABLES,
  access: ACCESS_TABLES,
  archives: ARCHIVES_TABLES,
  projects: PROJECTS_TABLES,
  boards: BOARDS_TABLES,
  screens: SCREENS_TABLES,
  agents: AGENTS_TABLES,
  comments: COMMENTS_TABLES,
  versions: VERSIONS_TABLES,
  proposals: PROPOSALS_TABLES,
  design: DESIGN_TABLES,
  live: LIVE_TABLES,
  start: START_TABLES,
});

type Described = (typeof TABLES)[number];

type SchemaTables = {
  [K in keyof typeof schema]: (typeof schema)[K] extends PgTable ? (typeof schema)[K] : never;
}[keyof typeof schema];

/** `true`, or the undescribed tables, which then fail to compile below. */
export type EveryTableDescribed =
  Exclude<SchemaTables, Described["table"]> extends never
    ? true
    : { undescribed: Exclude<SchemaTables, Described["table"]> };
/** @public A check the compiler runs: no code reads it. */
export const EVERY_TABLE_DESCRIBED: EveryTableDescribed = true;

/** Read through `scoped()` or `crossTenant()` alone. */
export type TenantTable = Extract<Described, { tenancy: "tenant" }>["table"];

/** A person's rows or nobody's, read through `unscoped()`. */
export type UntenantedTable = Extract<Described, { tenancy: "person" | "global" }>["table"];

/** The tables with a lock rank, which `locked()` accepts. */
export type LockedTable = Extract<Described, { lockRank: number }>["table"];

type SubjectOf<E> = E extends { readonly proposalSubject: infer S extends string } ? S : never;

/** `never` while no table declares a subject, as in a fork with no AI task yet. */
export type ProposalSubjectType = SubjectOf<Described>;

const hasSubject = <E extends TableDescriptor>(
  entry: E,
): entry is E & { readonly proposalSubject: SubjectOf<E> } => entry.proposalSubject !== undefined;

/** Widened, so a view over a field no table declares reads an empty list, not `never`. */
const DESCRIBED: readonly TableDescriptor[] = TABLES;

const BY_TABLE = new Map<PgTable, TableDescriptor>(DESCRIBED.map((entry) => [entry.table, entry]));

export function descriptorOf(table: unknown): TableDescriptor | undefined {
  return is(table, PgTable) ? BY_TABLE.get(table) : undefined;
}

export function lockRankOf(table: LockedTable): number {
  const rank = BY_TABLE.get(table)?.lockRank;
  if (rank === undefined) throw new Error(`${getTableName(table)} has no lock rank (db/tables.ts)`);
  return rank;
}

/** Each subject type's table, for `deleteSubject()` and the cleanup. */
export const PROPOSAL_SUBJECTS: readonly { type: ProposalSubjectType; table: PgTable }[] =
  TABLES.filter(hasSubject).map((entry) => ({ type: entry.proposalSubject, table: entry.table }));

export const OBJECT_COLUMNS: readonly {
  table: PgTable;
  column: AnyPgColumn;
  purpose: StoragePurpose;
}[] = DESCRIBED.flatMap((entry) =>
  (entry.objectColumns ?? []).map((object) => ({ table: entry.table, ...object })),
);

/**
 * Where a person's export finds their rows in a table (`jobs/export-person.ts`): by a column
 * holding their id, or by a column naming one of their rows in another table.
 */
export type PersonRows = {
  readonly table: PgTable;
  /** The table's database name, the export's key. */
  readonly name: string;
  /** The columns exported, by their database name: all but the descriptor's `secrets`. */
  readonly columns: readonly AnyPgColumn[];
} & (
  | { readonly by: "person"; readonly holders: readonly AnyPgColumn[] }
  | {
      readonly by: "row";
      readonly holder: AnyPgColumn;
      readonly of: {
        readonly table: PgTable;
        readonly id: AnyPgColumn;
        readonly person: AnyPgColumn;
      };
    }
);

/** The column `column` is keyed to, or `null`. */
function keyOf(column: AnyPgColumn): { table: PgTable; column: Column } | null {
  for (const key of getTableConfig(column.table).foreignKeys) {
    const { columns, foreignTable, foreignColumns } = key.reference();
    const at = columns.indexOf(column);
    const target = foreignColumns[at];
    if (at >= 0 && columns.length === 1 && target) return { table: foreignTable, column: target };
  }
  return null;
}

const keysToPerson = (column: AnyPgColumn) => keyOf(column)?.column === user.id;

/**
 * Every `person` table by its `owner`, and every `tenant` table holding a column keyed to
 * `user.id`, the rows a person wrote. Throws on an owner that reaches no person, so at load.
 */
export function personRowsIn(described: readonly TableDescriptor[]): PersonRows[] {
  const byTable = new Map<PgTable, TableDescriptor>(described.map((entry) => [entry.table, entry]));
  return described.flatMap((entry): PersonRows[] => {
    const secrets = new Set<unknown>(entry.secrets ?? []);
    const columns = getTableConfig(entry.table).columns.filter((column) => !secrets.has(column));
    const name = getTableName(entry.table);
    if (entry.tenancy === "tenant") {
      const holders = getTableConfig(entry.table).columns.filter(keysToPerson);
      return holders.length === 0
        ? []
        : [{ table: entry.table, name, columns, by: "person", holders }];
    }
    if (entry.tenancy !== "person") return [];
    const { owner } = entry;
    if (owner === user.id || keysToPerson(owner))
      return [{ table: entry.table, name, columns, by: "person", holders: [owner] }];
    const target = keyOf(owner);
    const parent = target && byTable.get(target.table);
    if (target && parent?.tenancy === "person" && keysToPerson(parent.owner))
      return [
        {
          table: entry.table,
          name,
          columns,
          by: "row",
          holder: owner,
          of: { table: parent.table, id: target.column as AnyPgColumn, person: parent.owner },
        },
      ];
    throw new Error(
      `${name}'s owner is keyed neither to user.id nor to a person table's row keyed to it (db/tables.ts)`,
    );
  });
}

export const PERSON_ROWS: readonly PersonRows[] = personRowsIn(DESCRIBED);
