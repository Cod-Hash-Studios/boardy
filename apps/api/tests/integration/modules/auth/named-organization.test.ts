import { beforeEach, describe, expect, it } from "bun:test";
import { type ApiResponse, IDEMPOTENCY_KEY_HEADER, ORGANIZATION_HEADER } from "@app/types";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { eq } from "drizzle-orm";
import { organization, projects, session as sessionTable } from "../../../../src/db/schema";
import { standingOf } from "../../../../src/modules/auth";
import { clearTestUser, setTestUser } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestOrganization,
  insertTestUser,
  removeMembership,
  type TestOrganization,
  type TestSession,
  type TestUser,
} from "../../../helpers/factories";
import { GET, POST, withAgent, withAuth } from "../../../helpers/request";
import { createTestApp } from "../../../helpers/test-app";

/**
 * A request acts in the organization it names, whichever the session holds: two tabs of one
 * person, each on its own (decision 0039). Every operation's refusal of an organization the caller
 * is no member of is in `access-matrix.test.ts`.
 */
const app = createTestApp();

let person: TestUser;
let session: TestSession;
/** The session's own organization, and another the person belongs to. */
let held: TestOrganization;
let other: TestOrganization;

const naming = (organizationId: string, more: Record<string, string> = {}) =>
  withAuth({ headers: { [ORGANIZATION_HEADER]: organizationId, ...more } });

const PROJECT = { logo: { color: "#ff7a45" } };

async function insertProject(organizationId: string, name: string) {
  const [row] = await db
    .insert(projects)
    .values({ organizationId, name, logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  return row?.id ?? "";
}

const projectsOf = async (organizationId: string) =>
  (
    await db
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.organizationId, organizationId))
  ).map((row) => row.name);

const namesRead = async (options = withAuth()) => {
  const { status, json } = await GET<ApiResponse<ProjectDTO[]>>(app, "/api/v1/projects", options);
  expect(status).toBe(200);
  return json.data.map((project) => project.name);
};

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  person = await insertTestUser();
  held = await insertTestOrganization(person.id);
  other = await insertTestOrganization(person.id);
  session = createTestSession(person.id, { activeOrganizationId: held.id });
  await setTestUser(person, session);
});

describe("the organization a request names", () => {
  it("is the one it reads, while the session holds another", async () => {
    await insertProject(held.id, "Ici");
    await insertProject(other.id, "Ailleurs");
    expect(await namesRead(naming(other.id))).toEqual(["Ailleurs"]);
    expect(await namesRead(naming(other.id.toUpperCase()))).toEqual(["Ailleurs"]);
    // Named by none, the session's: a client that names nothing goes on as before.
    expect(await namesRead()).toEqual(["Ici"]);
    expect(await namesRead(naming(held.id))).toEqual(["Ici"]);
  });

  it("is the one it writes in, and leaves the session where it was", async () => {
    const made = await POST(
      app,
      "/api/v1/projects",
      { ...PROJECT, name: "Né ici" },
      naming(other.id),
    );
    expect(made.status).toBe(201);
    expect(await projectsOf(other.id)).toEqual(["Né ici"]);
    expect(await projectsOf(held.id)).toEqual([]);
    const [row] = await db
      .select({ active: sessionTable.activeOrganizationId })
      .from(sessionTable)
      .where(eq(sessionTable.id, session.id));
    expect(row?.active).toBe(held.id);
  });

  it("opens to a session that holds none", async () => {
    await insertProject(other.id, "Ailleurs");
    await db.update(sessionTable).set({ activeOrganizationId: null });
    expect(await namesRead(naming(other.id))).toEqual(["Ailleurs"]);
    const none = await GET<{ code: string }>(app, "/api/v1/projects", withAuth());
    expect({ status: none.status, code: none.json.code }).toEqual({
      status: 403,
      code: "NO_ACTIVE_ORGANIZATION",
    });
  });

  it("gives each organization its own idempotency keys", async () => {
    const key = { [IDEMPOTENCY_KEY_HEADER]: crypto.randomUUID() };
    const send = (organizationId: string) =>
      POST(app, "/api/v1/projects", { ...PROJECT, name: "Même clé" }, naming(organizationId, key));
    expect((await send(held.id)).status).toBe(201);
    // Keyed to the session's, this one would replay the first and make nothing.
    const second = await send(other.id);
    expect(second.status).toBe(201);
    expect(second.raw.headers.get("idempotent-replayed")).toBeNull();
    expect((await send(other.id)).raw.headers.get("idempotent-replayed")).toBe("true");
    expect(await projectsOf(held.id)).toEqual(["Même clé"]);
    expect(await projectsOf(other.id)).toEqual(["Même clé"]);
  });

  it("holds a live stream open whichever organization the session moves to", async () => {
    expect(await standingOf(session.id, person.id, other.id)).toBe("owner");
    await db.update(sessionTable).set({ activeOrganizationId: null });
    expect(await standingOf(session.id, person.id, other.id)).toBe("owner");
    await removeMembership(person.id, other.id);
    expect(await standingOf(session.id, person.id, other.id)).toBeNull();
    expect(await standingOf(session.id, person.id, held.id)).toBe("owner");
  });
});

describe("an organization the caller is no member of", () => {
  const refusalOf = async (named: string) => {
    const { status, json } = await GET<Record<string, unknown>>(
      app,
      "/api/v1/projects",
      naming(named),
    );
    const { requestId: _own, instance: _too, ...said } = json;
    return { status, said };
  };

  it("answers the same, whether it exists, was deleted, was left a moment ago or is no id", async () => {
    const stranger = await insertTestUser();
    const foreign = await insertTestOrganization(stranger.id);
    const deleted = await insertTestOrganization(person.id);
    await db
      .update(organization)
      .set({ deletedAt: new Date() })
      .where(eq(organization.id, deleted.id));
    expect((await refusalOf(other.id)).status).toBe(200);
    await removeMembership(person.id, other.id);

    const left = await refusalOf(other.id);
    expect(left).toMatchObject({ status: 403, said: { code: "NO_ACTIVE_ORGANIZATION" } });
    for (const named of [foreign.id, deleted.id, crypto.randomUUID(), "", "not-an-id", "'; --"])
      expect({ named, ...(await refusalOf(named)) }).toEqual({ named, ...left });
  });

  it("is written nothing in, nor is the session's in its place", async () => {
    const stranger = await insertTestUser();
    const foreign = await insertTestOrganization(stranger.id);
    for (const named of [foreign.id, "", "not-an-id"]) {
      const { status } = await POST(
        app,
        "/api/v1/projects",
        { ...PROJECT, name: "Intrus" },
        naming(named),
      );
      expect(status).toBe(403);
    }
    expect(await projectsOf(foreign.id)).toEqual([]);
    expect(await projectsOf(held.id)).toEqual([]);
  });

  it("refuses the session's own once the person left it", async () => {
    await removeMembership(person.id, held.id);
    const { status, json } = await GET<{ code: string }>(app, "/api/v1/projects", withAuth());
    expect({ status, code: json.code }).toEqual({ status: 403, code: "NO_ACTIVE_ORGANIZATION" });
  });
});

describe("who names no organization of their own choosing", () => {
  it("reads a person's own operations whatever organization the request names", async () => {
    for (const named of [other.id, crypto.randomUUID(), "not-an-id"]) {
      const { status, json } = await GET<ApiResponse<{ activeOrganizationId: string }>>(
        app,
        "/api/v1/me",
        naming(named),
      );
      expect(status).toBe(200);
      expect(json.data.activeOrganizationId).toBe(held.id);
    }
  });

  it("keeps an agent link in its own organization, whatever its request names", async () => {
    await insertProject(held.id, "Du lien");
    await insertProject(other.id, "Ailleurs");
    const link = await insertTestAgentLink(person.id, held.id, { whole: true });
    const read = await namesRead(
      withAgent(link.secret, { headers: { [ORGANIZATION_HEADER]: other.id } }),
    );
    expect(read).toEqual(["Du lien"]);
  });

  it("gives a guest what is shared with them in the organization they name, and no more", async () => {
    const guest = await insertTestUser();
    const own = await insertTestOrganization(guest.id);
    await addTestMember(other.id, guest.id, "guest");
    await insertProject(other.id, "Pas partagé");
    await setTestUser(guest, createTestSession(guest.id, { activeOrganizationId: own.id }));
    expect(await namesRead(naming(other.id))).toEqual([]);
    const made = await POST(app, "/api/v1/projects", { ...PROJECT, name: "Non" }, naming(other.id));
    expect(made.status).toBe(403);
  });

  it("lets an operator act in each of the person's organizations, and in none of their own", async () => {
    const operator = await insertTestUser({ role: "admin" });
    const operators = await insertTestOrganization(operator.id);
    await insertProject(other.id, "De la personne");
    await setTestUser(
      person,
      createTestSession(person.id, {
        activeOrganizationId: held.id,
        impersonatedBy: operator.id,
      }),
    );
    expect(await namesRead(naming(other.id))).toEqual(["De la personne"]);
    const { status } = await GET(app, "/api/v1/projects", naming(operators.id));
    expect(status).toBe(403);
  });
});
