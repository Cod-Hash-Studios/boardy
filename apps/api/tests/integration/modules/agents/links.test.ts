import { beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import type { AgentLinkDTO, CreatedAgentLinkDTO } from "@app/types/modules/agents/dto";
import { AGENT_LINK_LIMITS } from "@app/types/modules/agents/limits";
import { and, eq } from "drizzle-orm";
import {
  agentLinks,
  auditLog,
  boardPages,
  boards,
  member,
  projects,
  shares,
} from "../../../../src/db/schema";
import { expectFail, expectSuccess } from "../../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestUser,
  removeMembership,
  type TestUser,
} from "../../../helpers/factories";
import { describeIsolation } from "../../../helpers/isolation";
import { DELETE, GET, PATCH, POST, withAgent, withAuth } from "../../../helpers/request";
import { createTestApp } from "../../../helpers/test-app";
import { agentsIsolation } from "./links.isolation";

/** The links' CRUD (AGT-01, AGT-02, AGT-04 to AGT-06, AGT-10). */
const app = createTestApp();

const SECRET = /^cb_[A-Za-z0-9_-]{43}$/;

async function project(organizationId: string, name = "Pomelo"): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({ organizationId, name, logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  if (!row) throw new Error("no project");
  return row.id;
}

async function board(organizationId: string, projectId: string, name = "Maquettes app") {
  const [row] = await db
    .insert(boards)
    .values({ organizationId, projectId, name })
    .returning({ id: boards.id });
  if (!row) throw new Error("no board");
  await db
    .insert(boardPages)
    .values({ organizationId, boardId: row.id, name: "Page 1", position: 0 });
  return row.id;
}

const key = () => ({ "idempotency-key": crypto.randomUUID() });

function create(body: unknown, headers: Record<string, string> = key()) {
  return POST<{ data: CreatedAgentLinkDTO }>(
    app,
    "/api/v1/agent-links",
    body,
    withAuth({ headers }),
  );
}

const list = () => GET<{ data: AgentLinkDTO[] }>(app, "/api/v1/agent-links", withAuth());

const folder = (
  scope: { kind: "project" | "board"; id: string }[],
  name = "Claude Code · MacBook",
) => ({
  kind: "folder",
  name,
  scope,
});

/** Signs in as `person`, active on `organizationId`. */
async function as(person: TestUser, organizationId: string, impersonatedBy: string | null = null) {
  await setTestUser(
    person,
    createTestSession(person.id, { activeOrganizationId: organizationId, impersonatedBy }),
  );
}

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

describe("a link on its person's whole account (AGT-10)", () => {
  const projects = (secret: string) =>
    GET<{ data: { name: string }[] }>(app, "/api/v1/projects", withAgent(secret));

  it("reaches every project its person does, one made after it included, where a scoped link stays on its own", async () => {
    const { org } = await signInMember("owner");
    const first = await project(org.id, "Pomelo");
    const whole = await create({ kind: "connector", name: "Claude", whole: true, scope: [] });
    expect(whole.status).toBe(201);
    expectSuccess<CreatedAgentLinkDTO>(whole.json);
    expect(whole.json.data).toMatchObject({ whole: true, scope: [] });
    const scoped = await create(folder([{ kind: "project", id: first }]));
    expectSuccess<CreatedAgentLinkDTO>(scoped.json);
    expect(scoped.json.data.whole).toBe(false);
    await project(org.id, "Dovetail");
    const names = async (secret: string) =>
      (await projects(secret)).json.data.map((one) => one.name).sort();
    expect(await names(whole.json.data.secret ?? "")).toEqual(["Dovetail", "Pomelo"]);
    expect(await names(scoped.json.data.secret ?? "")).toEqual(["Pomelo"]);
  });

  it("is narrowed to the projects named, and opened whole again, by its person; a link is never left with neither", async () => {
    const { org } = await signInMember("owner");
    const first = await project(org.id, "Pomelo");
    await project(org.id, "Dovetail");
    const made = await create({ kind: "connector", name: "Claude", whole: true, scope: [] });
    expectSuccess<CreatedAgentLinkDTO>(made.json);
    const { id } = made.json.data;
    const secret = made.json.data.secret ?? "";
    const change = (body: unknown, revision: number) =>
      PATCH<{ data: AgentLinkDTO }>(
        app,
        `/api/v1/agent-links/${id}`,
        body,
        withAuth({ headers: { "if-match": `"${revision}"` } }),
      );
    const narrowed = await change({ whole: false, scope: [{ kind: "project", id: first }] }, 1);
    expect(narrowed.status).toBe(200);
    expect(narrowed.json.data).toMatchObject({ whole: false, scope: [{ id: first }] });
    expect((await projects(secret)).json.data.map((one) => one.name)).toEqual(["Pomelo"]);
    const opened = await change({ whole: true }, narrowed.json.data.revision);
    expect(opened.json.data).toMatchObject({ whole: true, scope: [] });
    expect((await projects(secret)).json.data).toHaveLength(2);
    // Neither whole nor on anything: refused, at its making as at its change.
    expect((await create({ kind: "connector", name: "Rien", scope: [] })).status).toBe(400);
    expect((await change({ whole: false }, opened.json.data.revision)).status).toBe(400);
  });
});

describe("listing (AGT-01, AGT-04)", () => {
  it("none linked: an empty list", async () => {
    await signInMember("owner");
    const { status, json } = await list();
    expect(status).toBe(200);
    expectSuccess<AgentLinkDTO[]>(json);
    expect(json.data).toEqual([]);
  });

  it("a member sees their own links; owner and admin every live one of the organization", async () => {
    const { user: alice, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const bob = await insertTestUser({ name: "Bob" });
    await addTestMember(org.id, bob.id, "editor");
    await insertTestAgentLink(alice.id, org.id, { projects: [pomelo] });
    await insertTestAgentLink(bob.id, org.id, { projects: [pomelo] });
    await insertTestAgentLink(bob.id, org.id, { projects: [pomelo], revokedAt: new Date() });
    const owner = await list();
    expect(owner.json.data).toHaveLength(2);
    expect(owner.json.data.filter((link) => link.isOwn)).toHaveLength(1);
    await as(bob, org.id);
    const own = await list();
    expect(own.json.data).toHaveLength(1);
    expect(own.json.data[0]).toMatchObject({ isOwn: true, person: { id: bob.id, name: "Bob" } });
  });

  it("shows how it is linked, when it last acted and what it may (AGT-04)", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const maquettes = await board(org.id, pomelo);
    const link = await insertTestAgentLink(user.id, org.id, { boards: [maquettes] });
    expect((await list()).json.data[0]?.lastUsedAt).toBeNull();
    expect((await GET(app, `/api/v1/boards/${maquettes}`, withAgent(link.secret))).status).toBe(
      200,
    );
    const [shown] = (await list()).json.data;
    expect(shown).toMatchObject({
      kind: "folder",
      scope: [{ kind: "board", id: maquettes }],
      capabilities: expect.arrayContaining([
        "write_screens",
        "arrange",
        "manage",
        "comment",
        "delete",
      ]),
    });
    expect(shown?.lastUsedAt).not.toBeNull();
  });

  it("names each entry of its scope, a board's with its project, as they are named now (AGT-04)", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const atelier = await project(org.id, "Atelier");
    const maquettes = await board(org.id, atelier);
    await insertTestAgentLink(user.id, org.id, { projects: [pomelo], boards: [maquettes] });
    await db.update(boards).set({ name: "Maquettes v2" }).where(eq(boards.id, maquettes));
    const [shown] = (await list()).json.data;
    expect([...(shown?.scope ?? [])].sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: "board", id: maquettes, name: "Maquettes v2", projectId: atelier },
      { kind: "project", id: pomelo, name: "Pomelo", projectId: pomelo },
    ]);
  });
});

describe("listing many entries", () => {
  it("names them in as many statements for one board and one project as for many", async () => {
    const { user, org } = await signInMember("owner");
    const linked = async (count: number) => {
      const projectIds: string[] = [];
      const boardIds: string[] = [];
      for (let i = 0; i < count; i += 1) {
        const held = await project(org.id, `Projet ${i}`);
        projectIds.push(held);
        boardIds.push(await board(org.id, held, `Tableau ${i}`));
      }
      await insertTestAgentLink(user.id, org.id, { projects: projectIds, boards: boardIds });
    };
    await linked(1);
    // The first request reads what a session caches: counted apart.
    await list();
    const one = await countStatements(() => list());
    await linked(6);
    const many = await countStatements(() => list());
    expect(many).toBe(one);
    expect((await list()).json.data.flatMap((link) => link.scope)).toHaveLength(14);
  });
});

describe("making a link (AGT-02, AGT-05, AGT-10)", () => {
  it("answers its secret once, keeps its SHA-256 alone, and the secret opens its scope", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const maquettes = await board(org.id, pomelo);
    const { status, json, raw } = await create(folder([{ kind: "board", id: maquettes }]));
    expect(status).toBe(201);
    expectSuccess<CreatedAgentLinkDTO>(json);
    expect(raw.headers.get("location")).toBe(`/api/v1/agent-links/${json.data.id}`);
    const secret = json.data.secret ?? "";
    expect(secret).toMatch(SECRET);
    expect(json.data).toMatchObject({ kind: "folder", isOwn: true, person: { id: user.id } });
    // AGT-05: "Inviter et changer les droits" is off in a new link.
    expect([...json.data.capabilities].sort() as string[]).toEqual(
      ["arrange", "comment", "delete", "manage", "write_screens"].sort(),
    );
    const [row] = await db.select().from(agentLinks).where(eq(agentLinks.id, json.data.id));
    expect(row?.secretHash).toBe(createHash("sha256").update(secret).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(secret.slice(3));
    expect((await GET(app, `/api/v1/boards/${maquettes}`, withAgent(secret))).status).toBe(200);
    const [entry] = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "agent_link.created"));
    expect(entry?.targetId).toBe(json.data.id);
  });

  it("takes the capabilities it is made with, in the one request (AGT-05)", async () => {
    const { org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const { status, json } = await create({
      ...folder([{ kind: "project", id: pomelo }]),
      capabilities: ["arrange", "comment"],
    });
    expect(status).toBe(201);
    expectSuccess<CreatedAgentLinkDTO>(json);
    expect([...json.data.capabilities].sort() as string[]).toEqual(["arrange", "comment"]);
    expect(json.data.scope).toEqual([
      { kind: "project", id: pomelo, name: "Pomelo", projectId: pomelo },
    ]);
    expect((await list()).json.data[0]?.capabilities.sort()).toEqual(["arrange", "comment"]);
  });

  it("an idempotent replay answers the secret null: the lost link is listed and withdrawn", async () => {
    const { org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const headers = key();
    const body = folder([{ kind: "project", id: pomelo }]);
    const first = await create(body, headers);
    const replay = await create(body, headers);
    expect(replay.status).toBe(201);
    expect(replay.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(replay.json.data.id).toBe(first.json.data.id);
    expect(replay.json.data.secret).toBeNull();
    expect((await list()).json.data).toHaveLength(1);
  });

  it("refuses a scope wider than the person's access: another project's or organization's, 404 (AGT-10)", async () => {
    const elsewhere = await signInMember("owner");
    const theirs = await project(elsewhere.org.id, "Dovetail");
    await signInMember("owner");
    const { status, json } = await create(folder([{ kind: "project", id: theirs }]));
    expect(status).toBe(404);
    expectFail(json, "TARGET_NOT_FOUND");
  });

  it("a guest links an agent from what was shared with them alone: the board, never its project", async () => {
    const { user: owner, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const maquettes = await board(org.id, pomelo);
    const guest = await insertTestUser();
    await addTestMember(org.id, guest.id, "guest");
    const [held] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, guest.id), eq(member.organizationId, org.id)));
    await db.insert(shares).values({
      organizationId: org.id,
      projectId: pomelo,
      boardId: maquettes,
      memberId: held?.id ?? null,
      access: "edit",
      sharedByUserId: owner.id,
    });
    await as(guest, org.id);
    expect((await create(folder([{ kind: "board", id: maquettes }]))).status).toBe(201);
    const wider = await create(folder([{ kind: "project", id: pomelo }]));
    expect(wider.status).toBe(404);
    expectFail(wider.json, "TARGET_NOT_FOUND");
    // The board withdrawn from them and renamed since, their link says nothing of it any more.
    const scopeSeen = async () => (await list()).json.data.flatMap((link) => link.scope);
    expect(await scopeSeen()).toHaveLength(1);
    await db.delete(shares).where(eq(shares.boardId, maquettes));
    await db.update(boards).set({ name: "Rachat, confidentiel" }).where(eq(boards.id, maquettes));
    expect(await scopeSeen()).toEqual([]);
  });

  it("AGT-03: makes a connector's link as a folder's, and refuses an empty scope", async () => {
    const { org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const made = await create({ ...folder([{ kind: "project", id: pomelo }]), kind: "connector" });
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({ data: { kind: "connector" } });
    expect((await create(folder([]))).status).toBe(400);
  });

  it(`holds ${AGENT_LINK_LIMITS.perPerson} live links per person; a withdrawn one frees its place`, async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    for (let i = 0; i < AGENT_LINK_LIMITS.perPerson; i += 1)
      await insertTestAgentLink(user.id, org.id, { projects: [pomelo] });
    const refused = await create(folder([{ kind: "project", id: pomelo }]));
    expect(refused.status).toBe(403);
    expectFail(refused.json, "AGENT_LINK_LIMIT_REACHED");
    await db
      .update(agentLinks)
      .set({ revokedAt: new Date() })
      .where(eq(agentLinks.userId, user.id));
    expect((await create(folder([{ kind: "project", id: pomelo }]))).status).toBe(201);
  });

  it(`holds ${AGENT_LINK_LIMITS.scope} scope entries per link`, async () => {
    const { org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const rows = await db
      .insert(boards)
      .values(
        Array.from({ length: AGENT_LINK_LIMITS.scope }, (_, i) => ({
          organizationId: org.id,
          projectId: pomelo,
          name: `Board ${i}`,
        })),
      )
      .returning({ id: boards.id });
    const scope = rows.map((row) => ({ kind: "board" as const, id: row.id }));
    expect((await create(folder(scope))).status).toBe(201);
    const over = await create(folder([...scope, { kind: "project", id: pomelo }]));
    expect(over.status).toBe(400);
    expectFail(over.json, "VALIDATION_ERROR");
  });
});

describe("changing and withdrawing (AGT-05, AGT-06, AGT-10)", () => {
  it("a capability turned off holds at the agent's next call, against the revision read", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const link = await insertTestAgentLink(user.id, org.id, { projects: [pomelo] });
    const changed = await PATCH<{ data: AgentLinkDTO }>(
      app,
      `/api/v1/agent-links/${link.id}`,
      { capabilities: ["comment"] },
      withAuth({ headers: { "if-match": '"1"' } }),
    );
    expect(changed.status).toBe(200);
    expect(changed.json.data).toMatchObject({ capabilities: ["comment"], revision: 2 });
    const stale = await PATCH(
      app,
      `/api/v1/agent-links/${link.id}`,
      { name: "Autre" },
      withAuth({ headers: { "if-match": '"1"' } }),
    );
    expect(stale.status).toBe(412);
  });

  it("its use leaves the revision: a PATCH after a call still names revision 1", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const maquettes = await board(org.id, pomelo);
    const link = await insertTestAgentLink(user.id, org.id, { boards: [maquettes] });
    expect((await GET(app, `/api/v1/boards/${maquettes}`, withAgent(link.secret))).status).toBe(
      200,
    );
    const changed = await PATCH(
      app,
      `/api/v1/agent-links/${link.id}`,
      { name: "Claude Code · iMac" },
      withAuth({ headers: { "if-match": '"1"' } }),
    );
    expect(changed.status).toBe(200);
  });

  it("a scope narrowed holds at the next call (AGT-10)", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const maquettes = await board(org.id, pomelo);
    const site = await board(org.id, pomelo, "Site");
    const link = await insertTestAgentLink(user.id, org.id, { projects: [pomelo] });
    expect((await GET(app, `/api/v1/boards/${site}`, withAgent(link.secret))).status).toBe(200);
    const changed = await PATCH(
      app,
      `/api/v1/agent-links/${link.id}`,
      { scope: [{ kind: "board", id: maquettes }] },
      withAuth({ headers: { "if-match": '"1"' } }),
    );
    expect(changed.status).toBe(200);
    expect((await GET(app, `/api/v1/boards/${site}`, withAgent(link.secret))).status).toBe(404);
    expect((await GET(app, `/api/v1/boards/${maquettes}`, withAgent(link.secret))).status).toBe(
      200,
    );
  });

  it("withdrawn, its next call is refused at once (AGT-06)", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const maquettes = await board(org.id, pomelo);
    const link = await insertTestAgentLink(user.id, org.id, { boards: [maquettes] });
    const removed = await DELETE(app, `/api/v1/agent-links/${link.id}`, withAuth());
    expect(removed.status).toBe(204);
    const next = await GET(app, `/api/v1/boards/${maquettes}`, withAgent(link.secret));
    expect(next.status).toBe(401);
    expectFail(next.json, "AGENT_LINK_REVOKED");
    expect((await list()).json.data).toEqual([]);
    expect(
      await db.select().from(auditLog).where(eq(auditLog.action, "agent_link.revoked")),
    ).toHaveLength(1);
  });

  it("another's link: an admin withdraws it but changes it not; a member reaches it not", async () => {
    const { user: alice, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const bob = await insertTestUser();
    await addTestMember(org.id, bob.id, "editor");
    const carol = await insertTestUser();
    await addTestMember(org.id, carol.id, "editor");
    const links = [
      await insertTestAgentLink(bob.id, org.id, { projects: [pomelo] }),
      await insertTestAgentLink(bob.id, org.id, { projects: [pomelo] }),
    ];
    await as(carol, org.id);
    const hidden = await DELETE(app, `/api/v1/agent-links/${links[0]?.id}`, withAuth());
    expect(hidden.status).toBe(404);
    expectFail(hidden.json, "AGENT_LINK_NOT_FOUND");
    await as(alice, org.id);
    const changed = await PATCH(
      app,
      `/api/v1/agent-links/${links[0]?.id}`,
      { name: "Autre" },
      withAuth({ headers: { "if-match": '"1"' } }),
    );
    expect(changed.status).toBe(403);
    expect((await DELETE(app, `/api/v1/agent-links/${links[1]?.id}`, withAuth())).status).toBe(204);
  });
});

describe("an operator impersonating a person", () => {
  it("makes and changes no link, which would outlive the impersonation; reads and withdraws", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const link = await insertTestAgentLink(user.id, org.id, { projects: [pomelo] });
    const operator = await insertTestUser({ role: "admin" });
    await as(user, org.id, operator.id);
    const made = await create(folder([{ kind: "project", id: pomelo }]));
    expect(made.status).toBe(403);
    expectFail(made.json, "FORBIDDEN");
    const changed = await PATCH(
      app,
      `/api/v1/agent-links/${link.id}`,
      { name: "Autre" },
      withAuth({ headers: { "if-match": '"1"' } }),
    );
    expect(changed.status).toBe(403);
    expect((await list()).status).toBe(200);
    expect((await DELETE(app, `/api/v1/agent-links/${link.id}`, withAuth())).status).toBe(204);
  });
});

describe("a link made before the membership", () => {
  it("is refused once the member is removed and invited again, on the member's id", async () => {
    const { user, org } = await signInMember("owner");
    const pomelo = await project(org.id);
    const maquettes = await board(org.id, pomelo);
    const made = await create(folder([{ kind: "board", id: maquettes }]));
    const secret = made.json.data.secret ?? "";
    await removeMembership(user.id, org.id);
    await addTestMember(org.id, user.id, "owner");
    const next = await GET(app, `/api/v1/boards/${maquettes}`, withAgent(secret));
    expect(next.status).toBe(401);
    expectFail(next.json, "AGENT_LINK_REVOKED");
  });
});

describeIsolation(agentsIsolation);
