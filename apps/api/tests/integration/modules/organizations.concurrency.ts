import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { eq } from "drizzle-orm";
import { organization } from "../../../src/db/schema";
import { expectFail } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { DELETE, PATCH, PUT, withAuth } from "../../helpers/request";
import { base64, ONE_PIXEL_PNG } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `organizations` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** An author signed in to an organization of theirs. */
async function signedInAuthor() {
  const { user: author, org } = await signInMember();
  return { author, org };
}

export const ORGANIZATIONS_CASES = {
  "PATCH /api/v1/organization": {
    name: "a rename of the organization read at the revision another raised meanwhile is refused 412",
    run: async () => {
      const { org } = await signedInAuthor();
      const answer = await beside(
        (tx) =>
          tx`update organization set name = 'Held', revision = revision + 1 where id = ${org.id}`,
        () =>
          PATCH(
            app,
            "/api/v1/organization",
            { name: "Late" },
            withAuth({ headers: { "If-Match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(
        (await db.select().from(organization).where(eq(organization.id, org.id)))[0],
      ).toMatchObject({ name: "Held", revision: 2 });
    },
  },
  "PUT /api/v1/organization/logo": {
    name: "a logo sent at the revision another raised meanwhile is refused 412, the row as the other left it",
    run: async () => {
      const { org } = await signedInAuthor();
      const answer = await beside(
        (tx) =>
          tx`update organization set name = 'Held', revision = revision + 1 where id = ${org.id}`,
        () =>
          PUT(
            app,
            "/api/v1/organization/logo",
            { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
            withAuth({ headers: { "If-Match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(
        (await db.select().from(organization).where(eq(organization.id, org.id)))[0],
      ).toMatchObject({ name: "Held", logo: null, revision: 2 });
    },
  },
  "DELETE /api/v1/organization/logo": {
    name: "a logo taken away at the revision another raised meanwhile is refused 412, the logo kept",
    run: async () => {
      const { org } = await signedInAuthor();
      await db
        .update(organization)
        .set({ logo: "data:image/png;base64,AA==" })
        .where(eq(organization.id, org.id));
      const answer = await beside(
        (tx) =>
          tx`update organization set name = 'Held', revision = revision + 1 where id = ${org.id}`,
        () =>
          DELETE(app, "/api/v1/organization/logo", withAuth({ headers: { "If-Match": '"1"' } })),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(
        (await db.select().from(organization).where(eq(organization.id, org.id)))[0],
      ).toMatchObject({ name: "Held", logo: "data:image/png;base64,AA==", revision: 2 });
    },
  },
} satisfies Record<WriteRouteOf<"organizations">, Case>;
