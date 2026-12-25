import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import type { ApiError } from "@app/types";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { errorHandler } from "../../../src/common/error-handler";
import { organization } from "../../../src/db/schema";
import { expectFail } from "../../helpers/assertions";
import { db, resetDb } from "../../helpers/db";
import { DELETE, GET, POST } from "../../helpers/request";

/**
 * An integrity violation answers 409 or 400, since a client retries a 500 and replays the collision.
 * Provoked on the real database, because the question is where the SQLSTATE sits once Drizzle wraps the error.
 */
const app = new Hono();
app.onError(errorHandler);

app.get("/duplicate", async () => {
  const row = { name: "Acme", slug: "acme", createdAt: new Date() };
  await db.insert(organization).values(row);
  await db.insert(organization).values(row);
  return new Response("unreachable");
});

app.post("/dangling-reference", async () => {
  await db.insert(organization).values({
    // `organization` has no foreign key; `member` does, so this is the table
    // that can produce a 23503 with a syntactically valid payload.
    name: "Beta",
    slug: "beta",
    createdAt: new Date(),
  });
  const { member } = await import("../../../src/db/schema");
  await db.insert(member).values({
    organizationId: crypto.randomUUID(),
    userId: crypto.randomUUID(),
    role: "editor",
    createdAt: new Date(),
  });
  return new Response("unreachable");
});

/** Every template reference cascades or sets null, so a test table references an organization with `NO ACTION`. */
app.delete("/referenced", async () => {
  const [org] = await db
    .insert(organization)
    .values({ name: "Gamma", slug: "gamma", createdAt: new Date() })
    .returning({ id: organization.id });
  await db.execute(sql`insert into fk_probe (organization_id) values (${org?.id})`);
  await db.delete(organization).where(eq(organization.id, org?.id ?? ""));
  return new Response("unreachable");
});

app.get("/malformed-uuid", async () => {
  // What a route that forgot to validate an id sends the database.
  await db.select().from(organization).where(eq(organization.id, "not-a-uuid"));
  return new Response("unreachable");
});

describe("integrity violations", () => {
  beforeEach(resetDb);
  beforeAll(async () => {
    await db.execute(
      sql`create table fk_probe (id uuid primary key default gen_random_uuid(), organization_id uuid not null references organization (id))`,
    );
  });
  afterAll(async () => {
    await db.execute(sql`drop table fk_probe`);
  });

  it("answers 409 for a unique violation, not 500", async () => {
    const { status, json } = await GET<ApiError>(app, "/duplicate");
    expect(status).toBe(409);
    expectFail(json, "CONFLICT");
    // The constraint name and offending value must not reach a response body.
    expect(json.detail).toBe("Already exists");
    expect(JSON.stringify(json)).not.toContain("acme");
  });

  it("answers 400 for a creation whose reference points at nothing, with an issue on its body", async () => {
    const { status, json } = await POST<ApiError>(app, "/dangling-reference");
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
    expect(json.issues).toEqual([{ in: "body", pointer: "", message: json.detail }]);
  });

  it("answers 409 for a delete another row still depends on", async () => {
    const { status, json } = await DELETE<ApiError>(app, "/referenced");
    expect(status).toBe(409);
    expectFail(json, "CONFLICT");
    expect(JSON.stringify(json)).not.toContain("fk_probe");
  });

  it("answers 400 for a value its column type refuses, not 500", async () => {
    // A backstop: ids are validated before they reach a query, but a route or
    // a library endpoint that forgets must not answer 500 to a bad request.
    const { status, json } = await GET<ApiError>(app, "/malformed-uuid");
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
    expect(json.detail).toBe("Invalid value");
    expect(JSON.stringify(json)).not.toContain("not-a-uuid");
  });
});
