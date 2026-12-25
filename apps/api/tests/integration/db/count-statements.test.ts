import { describe, expect, it } from "bun:test";
import { sql } from "drizzle-orm";
import { countStatements, db } from "../../helpers/db";

/** A timer's statement on the same client, such as the realtime hub's ping, must count in no window. */
describe("countStatements()", () => {
  it("counts the statements its work sends, and none sent meanwhile from outside it", async () => {
    let release = () => {};
    // Created outside the window, as a timer's callback is, and run while it is open.
    const outside = new Promise<void>((resolve) => {
      release = resolve;
    }).then(() => db.execute(sql`select 'outside'`));
    const counted = await countStatements(async () => {
      await db.execute(sql`select 1`);
      release();
      await outside;
      await db.execute(sql`select 2`);
    });
    expect(counted).toBe(2);
  });
});
