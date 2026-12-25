import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { StoragePurpose } from "../modules/storage";

/**
 * Whose rows a table holds:
 *
 * - `tenant`: one organization's, read through `scoped()` or `crossTenant()`;
 * - `person`: one person's, read by their id through `unscoped()`;
 * - `global`: nobody's, read through `unscoped()`, such as a throttle's counter.
 */
export type TableTenancy = "tenant" | "person" | "global";

/**
 * What the code knows about a table beyond its columns, declared by its
 * module in `tables.ts`. Keyed by the table object, so a rename cannot leave it behind.
 */
export type TableDescriptor = PersonTableDescriptor | OtherTableDescriptor;

export interface PersonTableDescriptor extends DescriptorFields {
  readonly tenancy: "person";
  /**
   * Whose row it is, for the person's export (`jobs/export-person.ts`): a column keyed to
   * `user.id`, or to the id of another `person` table, whose row's person it then is. Named,
   * never inferred: `session.impersonated_by` keys to `user` too, and is not the row's person.
   */
  readonly owner: AnyPgColumn;
}

/** A `tenant` table's rows a person wrote are exported by its every column keyed to `user.id`. */
export interface OtherTableDescriptor extends DescriptorFields {
  readonly tenancy: "tenant" | "global";
}

interface DescriptorFields {
  readonly table: PgTable;
  /**
   * The table's place in the lock order `locked()` enforces, taken down the
   * ranks only. A module ranks its tables below those of the modules it depends on.
   */
  readonly lockRank?: number;
  /**
   * The subject type AI proposals name its rows by, set when AI output writes
   * to it. Its rows are deleted through `deleteSubject()` and carry a `revision`.
   */
  readonly proposalSubject?: string;
  /**
   * Columns naming a stored object, each with its storage purpose. Each is
   * keyed to `stored_objects (key)`, and the sweep keeps every object one names.
   */
  readonly objectColumns?: readonly ObjectColumn[];
  /**
   * Uuid columns with no foreign key, each with why. Every other uuid column
   * must be a key, so a deletion reaches it (`tests/unit/db/tables.test.ts`).
   */
  readonly unkeyed?: readonly UnkeyedColumn[];
  /** Left out of a person's export: they let their bearer act as the person. */
  readonly secrets?: readonly AnyPgColumn[];
}

export interface UnkeyedColumn {
  readonly column: AnyPgColumn;
  readonly reason: string;
}

export interface ObjectColumn {
  readonly column: AnyPgColumn;
  readonly purpose: StoragePurpose;
}

/**
 * Every module's tables in one list. A table listed by two modules throws at
 * load. The literal element types feed `TenantTable` and the other views.
 */
export function describedTables<const P extends Record<string, readonly TableDescriptor[]>>(
  modules: P,
): readonly P[keyof P][number][] {
  const owner = new Map<unknown, string>();
  const all: P[keyof P][number][] = [];
  for (const [module, tables] of Object.entries(modules) as [string, P[keyof P]][])
    for (const entry of tables) {
      const first = owner.get(entry.table);
      if (first !== undefined)
        throw new Error(`${module} describes a table ${first} describes already (db/tables.ts)`);
      owner.set(entry.table, module);
      all.push(entry);
    }
  return all;
}
