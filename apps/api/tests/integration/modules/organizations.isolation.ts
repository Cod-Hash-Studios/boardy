import { eq } from "drizzle-orm";
import { organization } from "../../../src/db/schema";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { DELETE, GET, PATCH, PUT, withAuth } from "../../helpers/request";
import { base64, ONE_PIXEL_PNG } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface World {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
}

const rowOfA = async (world: World) =>
  (
    await db
      .select({
        name: organization.name,
        logo: organization.logo,
        revision: organization.revision,
      })
      .from(organization)
      .where(eq(organization.id, world.orgA.id))
  )[0] ?? null;

/** The active organization's own row: another's owner reads and renames their own alone. */
export const organizationIsolation: IsolationSuite<World> = {
  module: "organizations",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const { alice, orgA, bob, orgB } = await twoOrganizations({
      a: { name: "Acme" },
      b: { name: "Globex" },
    });
    // A logo of its own, so taking it away is a write the row shows.
    await db
      .update(organization)
      .set({ logo: "data:image/png;base64,AA==" })
      .where(eq(organization.id, orgA.id));
    return { alice, orgA, bob, orgB };
  },
  cases: [
    {
      operation: "GET /api/v1/organization",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/organization", withAuth());
      },
      expect: {
        hides: { shows: (json) => (json as { data: { name: string } }).data.name === "Acme" },
      },
    },
    {
      operation: "PATCH /api/v1/organization",
      async send(world, sender) {
        await signInSender(world, sender);
        return PATCH(
          app,
          "/api/v1/organization",
          { name: "Renamed" },
          withAuth({ headers: { "If-Match": '"1"' } }),
        );
      },
      expect: { confines: true },
      state: rowOfA,
      audits: "organization.updated",
    },
    {
      operation: "PUT /api/v1/organization/logo",
      async send(world, sender) {
        await signInSender(world, sender);
        return PUT(
          app,
          "/api/v1/organization/logo",
          { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
          withAuth({ headers: { "If-Match": '"1"' } }),
        );
      },
      expect: { confines: true },
      state: rowOfA,
      audits: "organization.updated",
    },
    {
      operation: "DELETE /api/v1/organization/logo",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(
          app,
          "/api/v1/organization/logo",
          withAuth({ headers: { "If-Match": '"1"' } }),
        );
      },
      expect: { confines: true },
      state: rowOfA,
      audits: "organization.updated",
    },
  ],
};
