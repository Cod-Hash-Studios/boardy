import { beforeEach, describe, expect, it } from "bun:test";
import { eq, sql } from "drizzle-orm";
import type { ExecutesSql } from "../../../src/db/migration-journal";
import { rawRows } from "../../../src/db/returning";
import { account, session, user } from "../../../src/db/schema";
import { db, resetDb } from "../../helpers/db";
import { createTestSession, insertTestUser } from "../../helpers/factories";

/** Constraints on Better Auth's tables that the library relies on without declaring. */
describe("Better Auth's tables", () => {
  beforeEach(resetDb);

  it("links one external account to one user", async () => {
    // Better Auth fails when two accounts match a provider and account id, so the database refuses the second.
    const first = await insertTestUser();
    const second = await insertTestUser();
    const link = { providerId: "google", accountId: "108234567890" };
    await db.insert(account).values({ ...link, userId: first.id });

    const refusal = await db
      .insert(account)
      .values({ ...link, userId: second.id })
      .then(
        () => null,
        (error: { cause?: { code?: string } }) => error.cause?.code,
      );
    expect(refusal).toBe("23505");

    // The control: the same account id at another provider is another account.
    await db.insert(account).values({ ...link, providerId: "github", userId: second.id });
    expect(await db.select().from(account)).toHaveLength(2);
  });

  it("ends an impersonation when the operator's account is deleted", async () => {
    const operator = await insertTestUser({ role: "admin" });
    const target = await insertTestUser();
    const impersonation = createTestSession(target.id, { impersonatedBy: operator.id });
    const own = createTestSession(target.id);
    await db.insert(session).values([impersonation, own]);

    await db.delete(user).where(eq(user.id, operator.id));

    const left = await db.select({ id: session.id }).from(session);
    expect(left.map((row) => row.id)).toEqual([own.id]);
  });
});

/**
 * Constraints left `NOT VALID`, as `table.constraint`, each line with the
 * `@DEBT` that validates it. One missing from the list fails.
 */
const LEFT_NOT_VALID: readonly string[] = [
  // @DEBT(2027-03-31): validated by a migration of its own.
  "board_node.board_node_shape",
];

async function notValidated(executor: ExecutesSql): Promise<string[]> {
  const rows = rawRows<{ name: string }>(
    await executor.execute(
      sql`select conrelid::regclass::text || '.' || conname as name from pg_constraint
          where not convalidated and connamespace = 'public'::regnamespace order by 1`,
    ),
  );
  return rows.map((row) => row.name);
}

describe("a constraint left NOT VALID by the migrations", () => {
  it("is listed with the debt that validates it", async () => {
    expect(await notValidated(db)).toEqual([...LEFT_NOT_VALID]);
  });

  it("is found: one added NOT VALID is read, and gone once validated", async () => {
    let added: string[] = [];
    let validated: string[] = [];
    await db
      .transaction(async (tx) => {
        await tx.execute(sql`create table not_valid_probe (n integer)`);
        await tx.execute(
          sql`alter table not_valid_probe add constraint not_valid_probe_n check (n > 0) not valid`,
        );
        added = await notValidated(tx);
        await tx.execute(sql`alter table not_valid_probe validate constraint not_valid_probe_n`);
        validated = await notValidated(tx);
        tx.rollback();
      })
      .catch(() => undefined);
    expect(added).toContain("not_valid_probe.not_valid_probe_n");
    expect(validated).not.toContain("not_valid_probe.not_valid_probe_n");
  });
});
