import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { eq } from "drizzle-orm";
import { user } from "../../../src/db/schema";
import { expectFail } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { PATCH, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `users` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** An author signed in to an organization of theirs. */
async function signedInAuthor() {
  const { user: author, org } = await signInMember();
  return { author, org };
}

export const USERS_CASES = {
  "PATCH /api/v1/me": {
    name: "a rename of the account read at the revision another raised meanwhile is refused 412",
    run: async () => {
      const { author } = await signedInAuthor();
      const answer = await beside(
        (tx) =>
          tx`update "user" set name = 'Held', revision = revision + 1 where id = ${author.id}`,
        () =>
          PATCH(app, "/api/v1/me", { name: "Late" }, withAuth({ headers: { "If-Match": '"1"' } })),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect((await db.select().from(user).where(eq(user.id, author.id)))[0]).toMatchObject({
        name: "Held",
        revision: 2,
      });
    },
  },
} satisfies Record<WriteRouteOf<"users">, Case>;
