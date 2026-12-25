import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "../../../src/db/client";
import { invitation, member, organization, user } from "../../../src/db/schema";
import {
  crossTenant,
  grantAccess,
  ownOrganization,
  scoped,
  unscoped,
} from "../../../src/db/tenant";
import { aiActions } from "../../../src/modules/ai/schema";
import { throttle } from "../../../src/modules/rate-limit/schema";

/**
 * A table's tenancy decides by type which filter a statement compiles with, so a leaking
 * line does not compile. The cases are held by the typecheck and run to stay compiled.
 */
const grant = grantAccess("00000000-0000-4000-8000-000000000001", "job-payload");
const dialect = new PgDialect();
const text = (filter: ReturnType<typeof unscoped>) =>
  filter ? dialect.sqlToQuery(filter).sql : null;

/** Two plants: reasons no `CrossTenantKind` names. */
declare module "../../../src/db/tenant" {
  interface CrossTenantReasons {
    "planted-vendor-lookup": {
      kind: "vendor";
      why: "a vendor's callback finds its row in any organization";
    };
    "planted-bare-reason": "a reason declared with no kind";
  }
}

/** `tenantFrom()`, not `crossTenant()`, serves a visitor's or vendor's lookup: it keeps to a live organization. */
describe("a reason to cross every organization, by type", () => {
  it("is taken with a kind, and refused for a vendor's lookup or with none", () => {
    expect(crossTenant("audit-retention")).toBeUndefined();
    // @ts-expect-error no kind names a vendor's lookup: it is tenantFrom()'s
    crossTenant("planted-vendor-lookup");
    // @ts-expect-error a reason declares its kind
    crossTenant("planted-bare-reason");
  });
});

describe("a table's tenancy, by type", () => {
  it("scopes a tenant table, and refuses it under unscoped()", () => {
    const filters = [scoped(invitation, grant, eq(invitation.id, "x")), scoped(aiActions, grant)];
    expect(filters.every((filter) => filter !== undefined)).toBe(true);
    // @ts-expect-error an invitation is a tenant's row
    unscoped(invitation, eq(invitation.email, "ada@example.com"));
    // @ts-expect-error the ledger is an organization's
    unscoped(aiActions);
  });

  it("reads a person's or a global table unscoped(), and refuses it under scoped()", () => {
    const filters = [unscoped(user, eq(user.id, "x")), unscoped(member, eq(member.userId, "x"))];
    expect(filters.every((filter) => filter !== undefined)).toBe(true);
    // No condition, no filter: every row of a global table.
    expect(unscoped(throttle)).toBeUndefined();
    // @ts-expect-error a membership is read by its person, `organization_id` naming where
    scoped(member, grant);
    // @ts-expect-error a user has no tenant
    scoped(user, grant);
    // @ts-expect-error the organization's own row is ownOrganization()'s
    scoped(organization, grant);
    // @ts-expect-error a table no descriptor holds is none of them
    scoped({ organizationId: invitation.organizationId }, grant);
  });

  it("offers no relational API, which takes no scoped()", () => {
    // @ts-expect-error the client holds no schema (`db/client.ts`)
    expect(db.query.invitation).toBeUndefined();
  });

  it("filters at run time as the conditions say, the table naming the exception alone", () => {
    expect(text(unscoped(user, eq(user.id, "x")))).toBe('"user"."id" = $1');
    expect(text(scoped(invitation, grant))).toBe('"invitation"."organization_id" = $1');
    expect(text(ownOrganization(grant))).toBe('"organization"."id" = $1');
  });
});
