import { describe, expect, it } from "bun:test";
import { is } from "drizzle-orm";
import { getTableConfig, type Index, PgDialect, PgTable } from "drizzle-orm/pg-core";
import * as schema from "../../../src/db/schema";

/**
 * Postgres never indexes the referencing side of a foreign key, so deleting a user would
 * scan the whole audit log for each row. An index serves a key when the
 * key's columns lead it. A partial index serves only when its condition is the key's
 * column `is not null`.
 */
function columnNames(columns: unknown[]): string[] {
  // An expression index has no column name here, which ends the prefix.
  return columns.map((column) => (column as { name?: unknown }).name).map(String);
}

function leads(index: string[], key: string[]): boolean {
  return key.every((column, position) => index[position] === column);
}

const dialect = new PgDialect();

/** None when the condition excludes rows a key lookup needs. */
function indexColumns(index: Index): string[] {
  const columns = columnNames(index.config.columns);
  const where = index.config.where;
  if (!where) return columns;
  const condition = dialect.sqlToQuery(where).sql.toLowerCase();
  return condition.endsWith(`."${columns[0]}" is not null`) ? columns : [];
}

const tables: PgTable[] = Object.values(schema as Record<string, unknown>).filter(
  (value): value is PgTable => is(value, PgTable),
);

describe("the schema", () => {
  it("covers some tables", () => {
    // A barrel that exported nothing would pass the check below.
    expect(tables.length).toBeGreaterThan(5);
  });

  it("indexes every foreign key", () => {
    const unindexed: string[] = [];
    for (const table of tables) {
      const config = getTableConfig(table);
      const leadingColumns = [
        ...config.columns.filter((c) => c.primary || c.isUnique).map((c) => [c.name]),
        ...config.primaryKeys.map((key) => columnNames(key.columns)),
        ...config.uniqueConstraints.map((unique) => columnNames(unique.columns)),
        ...config.indexes.map(indexColumns),
      ];
      for (const foreignKey of config.foreignKeys) {
        const key = foreignKey.reference().columns.map((column) => column.name);
        if (!leadingColumns.some((index) => leads(index, key))) {
          unindexed.push(`${config.name}(${key.join(", ")})`);
        }
      }
    }
    expect(unindexed).toEqual([]);
  });
});
