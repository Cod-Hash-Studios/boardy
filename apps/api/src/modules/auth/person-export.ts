import { PERSON_ROWS } from "../../db/tables";
import { findAccountByEmail, personRowsOf } from "./queries";

/** A person's data as the database holds it, for their access and portability request. */
export interface PersonExport {
  person: string;
  exportedAt: string;
  /** By table name, a table holding none of their rows left out. */
  tables: Record<string, Record<string, unknown>[]>;
}

/**
 * Every row that is the person's, and every row they wrote in any organization, by the table
 * registry (`PERSON_ROWS`), the columns that let a bearer act as them left out. Throws on an
 * address no account holds. The operator verified the person's identity first.
 */
export async function exportPerson(email: string, now = new Date()): Promise<PersonExport> {
  const person = await findAccountByEmail(email);
  if (!person) throw new Error(`no account holds ${email}`);
  const tables: PersonExport["tables"] = {};
  for (const rows of PERSON_ROWS) {
    const found = await personRowsOf(rows, person.id);
    if (found.length > 0) tables[rows.name] = found;
  }
  return { person: person.id, exportedAt: now.toISOString(), tables };
}
