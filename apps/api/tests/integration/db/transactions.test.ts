import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { fetchWithin } from "../../../src/common/outbound";
import { refuseInsideTransaction } from "../../../src/common/transaction-scope";
import { MissingRowError, one, oneOrNull, rawRows } from "../../../src/db/returning";
import { member, organization, user } from "../../../src/db/schema";
import {
  afterCommit,
  deferTransaction,
  type Executor,
  executor,
  locked,
  withTransaction,
} from "../../../src/db/tenant";
import { sendAccountDeletedEmail } from "../../../src/modules/notifications";
import { db, resetDb } from "../../helpers/db";
import { createTestUser } from "../../helpers/factories";

async function userCount(): Promise<number> {
  return (await db.select({ id: user.id }).from(user)).length;
}

describe("withTransaction", () => {
  beforeEach(resetDb);

  it("joins the transaction a call already runs in", async () => {
    await withTransaction(async (outer) => {
      await withTransaction(async (inner) => {
        expect(inner).toBe(outer);
        await inner.insert(user).values(createTestUser());
      });
      // A query naming no executor reads in that transaction, and sees it.
      expect(executor()).toBe(outer);
      expect(await executor().select({ id: user.id }).from(user)).toHaveLength(1);
    });
    expect(await userCount()).toBe(1);
  });

  it("rolls the joined work back with the transaction it joined", async () => {
    const failed = await withTransaction(async (tx) => {
      await withTransaction((inner) => inner.insert(user).values(createTestUser()));
      await tx.insert(user).values(createTestUser());
      throw new Error("refused after both writes");
    }).catch((error: Error) => error.message);
    expect(failed).toBe("refused after both writes");
    expect(await userCount()).toBe(0);
  });

  it("runs afterCommit work once the transaction committed, and never after a rollback", async () => {
    const ran: string[] = [];
    await withTransaction(async (tx) => {
      await tx.insert(user).values(createTestUser());
      afterCommit(async () => {
        ran.push(`committed with ${await userCount()} user`);
      });
      expect(ran).toEqual([]);
    });
    expect(ran).toEqual(["committed with 1 user"]);

    await withTransaction(async () => {
      afterCommit(() => {
        ran.push("rolled back");
      });
      throw new Error("refused");
    }).catch(() => undefined);
    expect(ran).toEqual(["committed with 1 user"]);
  });

  it("runs every afterCommit step once committed, reporting one that throws instead of failing the caller", async () => {
    const ran: string[] = [];
    const reported: string[] = [];
    const quiet = spyOn(console, "error").mockImplementation((line: unknown) => {
      reported.push(String(line));
    });
    try {
      const value = await withTransaction(async (tx) => {
        await tx.insert(user).values(createTestUser());
        afterCommit(() => {
          throw new Error("the notification failed");
        });
        afterCommit(() => {
          ran.push("the next step");
        });
        return "committed";
      });
      expect(value).toBe("committed");
    } finally {
      quiet.mockRestore();
    }
    expect(ran).toEqual(["the next step"]);
    expect(reported.some((line) => line.includes("the notification failed"))).toBe(true);
    expect(await userCount()).toBe(1);
  });

  it("refuses afterCommit work outside a transaction, where nothing would wait for a commit", () => {
    const ran: string[] = [];
    expect(() =>
      afterCommit(() => {
        ran.push("now");
      }),
    ).toThrow(
      "afterCommit() outside a transaction: call it inside withTransaction, or make the effect directly",
    );
    expect(ran).toEqual([]);
  });
});

/** A vendor call inside a transaction would hold its locks for the wait and still leave if it rolled back. */
describe("refuseInsideTransaction", () => {
  beforeEach(resetDb);
  const INSIDE = /an email inside an open transaction: hand it to afterCommit\(\)/;

  it("passes outside a transaction and inside afterCommit work, and refuses inside one", async () => {
    refuseInsideTransaction("an email");
    const after: string[] = [];
    const refused = await withTransaction(async () => {
      afterCommit(() => {
        refuseInsideTransaction("an email");
        after.push("sent after the commit");
      });
      refuseInsideTransaction("an email");
    }).catch((error: Error) => error.message);
    expect(refused).toMatch(INSIDE);
    await withTransaction(async () => {
      afterCommit(() => {
        refuseInsideTransaction("an email");
        after.push("sent after the commit");
      });
    });
    expect(after).toEqual(["sent after the commit"]);
  });

  it("holds the email sender and the outbound door, so neither leaves from inside one", async () => {
    const quiet = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const refused = await withTransaction(async () => {
        const email = await sendAccountDeletedEmail({ to: "a@example.test", locale: "en" }).catch(
          (error: Error) => error.message,
        );
        const vendor = await fetchWithin(1_000, "http://127.0.0.1:9/").catch(
          (error: Error) => error.message,
        );
        return [email, vendor];
      });
      expect(refused).toEqual([
        expect.stringMatching(/^An email inside an open transaction/),
        expect.stringMatching(/^A vendor's request inside an open transaction/),
      ]);
      // Outside one, the dev sender logs the message.
      await sendAccountDeletedEmail({ to: "a@example.test", locale: "en" });
      expect(quiet).toHaveBeenCalledTimes(1);
    } finally {
      quiet.mockRestore();
    }
  });

  it("passes in a deferred transaction until its first write, and refuses from then to its end", async () => {
    const seen: string[] = [];
    const attempt = (when: string) => {
      try {
        refuseInsideTransaction("an email");
        seen.push(`${when}: sent`);
      } catch {
        seen.push(`${when}: refused`);
      }
    };
    await deferTransaction(async () => {
      attempt("before the first write");
      await withTransaction((tx) => tx.insert(user).values(createTestUser()));
      attempt("after the write that opened it");
      return { commit: true, value: null };
    });
    expect(seen).toEqual([
      "before the first write: sent",
      "after the write that opened it: refused",
    ]);
  });
});

/** Locks go down the tables' ranks (`lockRank`), so two writes never wait on each other in two orders. */
describe("locked", () => {
  beforeEach(resetDb);

  const lockOrganizations = (tx: Executor) =>
    locked(organization, tx.select({ id: organization.id }).from(organization));
  const lockMembers = (tx: Executor) => locked(member, tx.select({ id: member.id }).from(member));

  it("takes locks down the order, a table again included", async () => {
    const done = await withTransaction(async (tx) => {
      await lockOrganizations(tx);
      await lockMembers(tx);
      await lockMembers(tx);
      return "committed";
    });
    expect(done).toBe("committed");
  });

  it("refuses a lock above one the transaction holds, naming both tables", async () => {
    const refused = await withTransaction(async (tx) => {
      await lockMembers(tx);
      await lockOrganizations(tx);
    }).catch((error: Error) => error.message);
    expect(refused).toBe(
      "organization is locked after member, against the lock ranks (db/tables.ts)",
    );
  });

  it("refuses a lock outside a transaction, which would end with its statement", () => {
    expect(() => lockOrganizations(db)).toThrow(/outside a transaction/);
  });

  it("judges each transaction on its own, and a joined one as the one it joined", async () => {
    await withTransaction(async (tx) => lockMembers(tx));
    await withTransaction(async (tx) => lockOrganizations(tx));
    const refused = await withTransaction(async (outer) => {
      await lockMembers(outer);
      await withTransaction(async (inner) => lockOrganizations(inner));
    }).catch((error: Error) => error.message);
    expect(refused).toMatch(/organization is locked after member/);
  });

  // A lock named for another table than its query reads would be judged at the wrong rank.
  it("refuses a name that is not the table its query reads", async () => {
    const refused = await withTransaction(async (tx) =>
      locked(organization, tx.select({ id: member.id }).from(member)),
    ).catch((error: Error) => error.message);
    expect(refused).toBe(
      "locked(organization) reads member: name the table its query selects from",
    );
  });
});

describe("deferTransaction", () => {
  beforeEach(resetDb);

  it("holds no transaction until one is asked for, then runs every statement in it", async () => {
    await deferTransaction(async () => {
      expect(executor()).toBe(db);
      await withTransaction((tx) => tx.insert(user).values(createTestUser()));
      // Opened: a statement naming no executor reads in it.
      expect(executor()).not.toBe(db);
      expect(await executor().select({ id: user.id }).from(user)).toHaveLength(1);
      await withTransaction((tx) => tx.insert(user).values(createTestUser()));
      return { commit: true, value: null };
    });
    expect(await userCount()).toBe(2);
  });

  it("commits or rolls back as its owner settles it, and runs afterCommit work on a commit only", async () => {
    const ran: string[] = [];
    const work = (commit: boolean) =>
      deferTransaction(async () => {
        await withTransaction(async (tx) => {
          await tx.insert(user).values(createTestUser());
          afterCommit(() => {
            ran.push(commit ? "committed" : "rolled back");
          });
        });
        expect(ran).toEqual([]);
        return { commit, value: null };
      });
    await work(false);
    expect(await userCount()).toBe(0);
    await work(true);
    expect(await userCount()).toBe(1);
    expect(ran).toEqual(["committed"]);
  });

  it("rolls back when its work throws", async () => {
    const failed = await deferTransaction(async () => {
      await withTransaction((tx) => tx.insert(user).values(createTestUser()));
      throw new Error("refused after a write");
    }).catch((error: Error) => error.message);
    expect(failed).toBe("refused after a write");
    expect(await userCount()).toBe(0);
  });
});

describe("one and oneOrNull", () => {
  beforeEach(resetDb);

  it("answer the row a statement returns", async () => {
    const written = await one(
      db.insert(user).values(createTestUser()).returning({ id: user.id }),
      "an insert answers its row",
    );
    expect(await oneOrNull(db.select().from(user).where(eq(user.id, written.id)))).toMatchObject({
      id: written.id,
    });
  });

  it("tell a missing row: a fault for one, null for oneOrNull", async () => {
    const missing = db.select().from(user).where(eq(user.email, "nobody@example.test"));
    expect(await oneOrNull(missing)).toBeNull();
    await expect(one(missing, "the user was not found")).rejects.toBeInstanceOf(MissingRowError);
  });
});

describe("rawRows", () => {
  it("reads the rows of a raw statement as postgres-js answers them", async () => {
    expect(rawRows<{ a: number }>(await db.execute(sql`select 1::int as a`))).toEqual([{ a: 1 }]);
  });
});
