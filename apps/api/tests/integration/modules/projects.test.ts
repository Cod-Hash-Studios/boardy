import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { SharesDTO } from "@app/types/modules/access/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { PROJECT_LIMITS } from "@app/types/modules/projects/limits";
import { and, eq } from "drizzle-orm";
import { personReach } from "../../../src/common/reach";
import {
  archiveEntries,
  auditLog,
  boards as boardRows,
  invitation,
  member,
  projects,
  shares,
  user,
} from "../../../src/db/schema";
import { grantAccess } from "../../../src/db/tenant";
import * as resend from "../../../src/integrations/resend/client";
import * as siteIcon from "../../../src/integrations/site-icon";
import { accessOf, type TargetState, targetsHook } from "../../../src/modules/access";
import { clearTestUser, useRealAuth } from "../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../helpers/db";
import { addTestMember, insertTestAgentLink, insertTestUser } from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { type RealAuthClient, signedIn, signUpWithOrganization } from "../../helpers/real-auth";
import { createTestApp } from "../../helpers/test-app";
import { projectsIsolation } from "./projects.isolation";

/** `projects`: an organization's projects, their name and their logo (PRJ-01 to PRJ-03, PRJ-06, PRJ-07). */
const app = createTestApp();

const POMELO_LOGO = { color: "#ff7a45" } as const;

/** A PNG by its signature, which is all the API reads of an image. */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString("base64")}`;

/** Stands in for `boards`, whose half of `targetsHook` it replaces. */
const boards = new Map<string, TargetState>();
let restoreTargets: () => void = () => {};
let restoreEmail: (() => void)[] = [];

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
  boards.clear();
  const before = targetsHook.get();
  targetsHook.set({ ...before, board: async (_grant, id) => boards.get(id) ?? null });
  restoreTargets = () => targetsHook.set(before);
  const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
  const send = spyOn(resend, "sendWithResend").mockImplementation(async () => ({ id: "email" }));
  restoreEmail = [() => configured.mockRestore(), () => send.mockRestore()];
});

afterEach(() => {
  restoreTargets();
  for (const undo of restoreEmail) undo();
});

type Answer<T> = ApiResponse<T> & { code?: string };

async function create(client: RealAuthClient, body: unknown) {
  return client.call<Answer<ProjectDTO>>("/api/v1/projects", body);
}

/** The order two logo changes were made in, read from what each left: the image goes last. */
const order = (metadata: unknown) => ((metadata as { to: { image: boolean } }).to.image ? 0 : 1);

async function list(client: RealAuthClient) {
  return client.call<Answer<ProjectDTO[]>>("/api/v1/projects");
}

/** A person with a role in the owner's organization, signed in with it active. */
async function memberAs(organizationId: string, role: "editor" | "commenter" | "viewer") {
  const email = `${role}@test.dev`;
  const person = await insertTestUser({ email });
  await addTestMember(organizationId, person.id, role);
  const client = await signedIn(app, email);
  await client.call("/api/auth/organization/set-active", { organizationId });
  return client;
}

/** Shares `target` with Camille, who accepts the invitation and comes in as a guest. */
async function guestOn(owner: RealAuthClient, target: { kind: "project" | "board"; id: string }) {
  const shared = await owner.call<Answer<unknown>>("/api/v1/shares", {
    target,
    email: "camille@test.dev",
    access: "comment",
  });
  expect(shared.status).toBe(201);
  const camille = await signedIn(app, "camille@test.dev");
  const [pending] = await db.select().from(invitation).where(eq(invitation.role, "guest"));
  await camille.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });
  return camille;
}

describe("the projects of an organization", () => {
  it("PRJ-01: lists none for a new organization", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const answer = await list(owner.client);
    expect(answer.status).toBe(200);
    expect(answer.json.data).toEqual([]);
  });

  it("PRJ-02: makes a project from a name and a logo, lists it, and records who made it", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const made = await create(owner.client, { name: "  Pomelo ", logo: POMELO_LOGO });
    expect(made.status).toBe(201);
    expect(made.json.data).toMatchObject({
      name: "Pomelo",
      logo: POMELO_LOGO,
      figures: { boards: 0, people: 1, agents: 0 },
      myAccess: "edit",
      revision: 1,
    });
    expect((await list(owner.client)).json.data.map((project) => project.name)).toEqual(["Pomelo"]);
    const [audit] = await db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.targetId, made.json.data.id));
    expect(audit?.action).toBe("project.created");
  });

  it("PRJ-02: refuses a name under two characters, and keeps none", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const made = await create(owner.client, { name: "P", logo: POMELO_LOGO });
    expect(made.status).toBe(400);
    expect(made.json.code).toBe("VALIDATION_ERROR");
    expect(await db.select().from(projects)).toHaveLength(0);
  });

  it("PRJ-03: changes the logo against the revision read, and refuses a stale one", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const { id } = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    const logo = { color: "#5b3df5" };
    const changed = await owner.client.patch<Answer<ProjectDTO>>(
      `/api/v1/projects/${id}`,
      { logo },
      1,
    );
    expect(changed.status).toBe(200);
    expect(changed.json.data).toMatchObject({ logo, revision: 2, name: "Pomelo" });
    const stale = await owner.client.patch<Answer<ProjectDTO>>(
      `/api/v1/projects/${id}`,
      { name: "Pomelo 2" },
      1,
    );
    expect(stale.status).toBe(412);
    const read = await owner.client.call<Answer<ProjectDTO>>(`/api/v1/projects/${id}`);
    expect(read.json.data).toMatchObject({ logo, name: "Pomelo" });
  });

  it("PRJ-03: keeps a logo's image, leaves it alone when the logo names none, and takes it away on null", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const made = await create(owner.client, {
      name: "Pomelo",
      logo: { color: "#ff7a45", image: PNG },
    });
    expect(made.status).toBe(201);
    expect(made.json.data.logo).toEqual({ color: "#ff7a45", image: PNG });
    const { id } = made.json.data;
    const recoloured = await owner.client.patch<Answer<ProjectDTO>>(
      `/api/v1/projects/${id}`,
      { logo: { color: "#1c2024" } },
      1,
    );
    expect(recoloured.json.data.logo).toEqual({ color: "#1c2024", image: PNG });
    const bare = await owner.client.patch<Answer<ProjectDTO>>(
      `/api/v1/projects/${id}`,
      { logo: { color: "#1c2024", image: null } },
      2,
    );
    expect(bare.json.data.logo).toEqual({ color: "#1c2024", image: null });
    const entries = await db
      .select({ action: auditLog.action, metadata: auditLog.metadata })
      .from(auditLog)
      .where(and(eq(auditLog.targetId, id), eq(auditLog.action, "project.logo_changed")));
    // The entries say an image came or went, and never hold it.
    expect(entries.map((entry) => entry.metadata).sort((a, b) => order(a) - order(b))).toEqual([
      { from: { color: "#ff7a45", image: true }, to: { color: "#1c2024", image: true } },
      { from: { color: "#1c2024", image: true }, to: { color: "#1c2024", image: false } },
    ]);
  });

  it("PRJ-03: refuses a colour that is no #rrggbb, an image that is not the one it declares, and an image beside a site", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    for (const logo of [
      { color: "orange" },
      { color: "#FF7A45" },
      { color: "#ff7a45", image: "data:image/svg+xml;base64,PHN2Zz4=" },
      { color: "#ff7a45", image: "https://pomelo.app/logo.png" },
      { color: "#ff7a45", image: PNG, site: "pomelo.app" },
    ]) {
      const made = await create(owner.client, { name: "Pomelo", logo });
      expect(`${JSON.stringify(logo).slice(0, 60)}: ${made.status} ${made.json.code}`).toBe(
        `${JSON.stringify(logo).slice(0, 60)}: 400 VALIDATION_ERROR`,
      );
    }
    // A page's bytes under an image's name: its declared type passes the shape, not the read.
    const disguised = `data:image/png;base64,${Buffer.from("<html>").toString("base64")}`;
    const made = await create(owner.client, {
      name: "Pomelo",
      logo: { color: "#ff7a45", image: disguised },
    });
    expect(made.status).toBe(422);
    expect(made.json.code).toBe("LOGO_IMAGE_REFUSED");
    expect(await db.select().from(projects)).toHaveLength(0);
  });

  it("PRJ-03: takes a site's own icon for the logo, and keeps the logo as it was when the site gives none", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const { id } = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    const asked: string[] = [];
    const icon = spyOn(siteIcon, "siteIconOf").mockImplementation(async (site) => {
      asked.push(site);
      return site === "pomelo.app" ? { bytes: PNG_BYTES, mediaType: "image/png" } : null;
    });
    restoreEmail.push(() => icon.mockRestore());
    const fetched = await owner.client.patch<Answer<ProjectDTO>>(
      `/api/v1/projects/${id}`,
      { logo: { color: "#ff7a45", site: "pomelo.app" } },
      1,
    );
    expect(fetched.status).toBe(200);
    expect(fetched.json.data.logo).toEqual({ color: "#ff7a45", image: PNG });
    const none = await owner.client.patch<Answer<ProjectDTO>>(
      `/api/v1/projects/${id}`,
      { logo: { color: "#0b8a6a", site: "intranet.pomelo.app" } },
      2,
    );
    expect(none.status).toBe(422);
    expect(none.json.code).toBe("SITE_ICON_NOT_FOUND");
    expect(asked).toEqual(["pomelo.app", "intranet.pomelo.app"]);
    const read = await owner.client.call<Answer<ProjectDTO>>(`/api/v1/projects/${id}`);
    expect(read.json.data).toMatchObject({ logo: { color: "#ff7a45", image: PNG }, revision: 2 });
  });

  it("PRJ-06: a viewer or a commenter reads the projects, and makes, renames or deletes none", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const { id } = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    for (const role of ["viewer", "commenter"] as const) {
      const person = await memberAs(owner.organizationId, role);
      const listed = await list(person);
      expect(listed.json.data.map((project) => [project.name, project.myAccess])).toEqual([
        ["Pomelo", role === "viewer" ? "view" : "comment"],
      ]);
      expect((await create(person, { name: "Dovetail", logo: POMELO_LOGO })).status).toBe(403);
      const renamed = await person.patch(`/api/v1/projects/${id}`, { name: "Autre" }, 1);
      expect(renamed.status).toBe(403);
      expect((await person.send(`/api/v1/projects/${id}`, { method: "DELETE" })).status).toBe(403);
    }
    expect((await db.select().from(projects)).map((row) => row.name)).toEqual(["Pomelo"]);
  });

  it("PRJ-07: a guest of a board sees its project alone, with no access of the project's own", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const pomelo = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    await create(owner.client, { name: "Dovetail", logo: { color: "#0b8a6a" } });
    const maquettes = crypto.randomUUID();
    boards.set(maquettes, { projectId: pomelo.id, name: "Maquettes app", archived: false });
    const camille = await guestOn(owner.client, { kind: "board", id: maquettes });
    const listed = await list(camille);
    expect(listed.json.data.map((project) => [project.name, project.myAccess])).toEqual([
      ["Pomelo", null],
    ]);
    expect((await camille.call(`/api/v1/projects/${pomelo.id}`)).status).toBe(200);
    expect((await create(camille, { name: "Mien", logo: POMELO_LOGO })).status).toBe(403);
    // Seen through its board, the project exists for her: refused, not hidden (0013).
    const renamed = await camille.patch(`/api/v1/projects/${pomelo.id}`, { name: "Autre" }, 1);
    expect(renamed.status).toBe(403);
  });

  it("PRJ-07: a guest of a project sees it with the share's access, and no other project", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const pomelo = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    const dovetail = (await create(owner.client, { name: "Dovetail", logo: { color: "#0b8a6a" } }))
      .json.data;
    const camille = await guestOn(owner.client, { kind: "project", id: pomelo.id });
    expect(
      (await list(camille)).json.data.map((project) => [project.name, project.myAccess]),
    ).toEqual([["Pomelo", "comment"]]);
    const hidden = await camille.call<Answer<unknown>>(`/api/v1/projects/${dovetail.id}`);
    expect(hidden.status).toBe(404);
    expect(hidden.json.code).toBe("PROJECT_NOT_FOUND");
  });

  it("counts the people on a project: the members, and the guests it or its boards are shared with", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const pomelo = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    await memberAs(owner.organizationId, "editor");
    await guestOn(owner.client, { kind: "project", id: pomelo.id });
    const read = await owner.client.call<Answer<ProjectDTO>>(`/api/v1/projects/${pomelo.id}`);
    expect(read.json.data.figures.people).toBe(3);
  });

  it("PRJ-09: counts the agents linked to a project: on it, on a board of it, or on all their person reaches", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const { organizationId } = owner;
    const pomelo = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    const dovetail = (await create(owner.client, { name: "Dovetail", logo: { color: "#0b8a6a" } }))
      .json.data;
    const counted = async () =>
      Object.fromEntries(
        (await list(owner.client)).json.data.map((one) => [one.name, one.figures.agents]),
      );
    expect(await counted()).toEqual({ Dovetail: 0, Pomelo: 0 });

    const [board] = await db
      .insert(boardRows)
      .values({ organizationId, projectId: pomelo.id, name: "Maquettes" })
      .returning({ id: boardRows.id });
    const editor = await insertTestUser({ email: "editor@test.dev" });
    await addTestMember(organizationId, editor.id, "editor");
    // On the project and on a board of it: one agent, counted once.
    await insertTestAgentLink(editor.id, organizationId, {
      projects: [pomelo.id],
      boards: [board?.id ?? ""],
    });
    expect(await counted()).toEqual({ Dovetail: 0, Pomelo: 1 });
    await insertTestAgentLink(editor.id, organizationId, { whole: true });
    expect(await counted()).toEqual({ Dovetail: 1, Pomelo: 2 });

    // A guest's agent goes no further than the guest (AGT-07).
    await guestOn(owner.client, { kind: "project", id: pomelo.id });
    const [camille] = await db.select().from(user).where(eq(user.email, "camille@test.dev"));
    await insertTestAgentLink(camille?.id ?? "", organizationId, { whole: true });
    await insertTestAgentLink(camille?.id ?? "", organizationId, { projects: [dovetail.id] });
    expect(await counted()).toEqual({ Dovetail: 1, Pomelo: 3 });
    // The project shared with them opens its boards too.
    await insertTestAgentLink(camille?.id ?? "", organizationId, { boards: [board?.id ?? ""] });
    expect(await counted()).toEqual({ Dovetail: 1, Pomelo: 4 });

    // Neither a link withdrawn, nor one whose person left the organization.
    await insertTestAgentLink(editor.id, organizationId, { whole: true, revokedAt: new Date() });
    await insertTestAgentLink(editor.id, organizationId, { whole: true, memberId: null });
    expect(await counted()).toEqual({ Dovetail: 1, Pomelo: 4 });
  });

  it("PRJ-09, AGT-07: counts no agent on a board its person may open no more, nor on an archived one", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const { organizationId } = owner;
    const { id } = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    const agents = async () => (await list(owner.client)).json.data[0]?.figures.agents;
    const made = await db
      .insert(boardRows)
      .values(["Une", "Deux"].map((name) => ({ organizationId, projectId: id, name })))
      .returning({ id: boardRows.id });
    const [one = "", two = ""] = made.map((board) => board.id);
    for (const board of [one, two])
      boards.set(board, { projectId: id, name: "Maquettes", archived: false });
    const guestClient = await guestOn(owner.client, { kind: "board", id: one });
    const [camille] = await db.select().from(user).where(eq(user.email, "camille@test.dev"));
    const [guest] = await db
      .select()
      .from(member)
      .where(eq(member.userId, camille?.id ?? ""));
    await db.insert(shares).values({
      organizationId,
      projectId: id,
      boardId: two,
      memberId: guest?.id ?? "",
      access: "view",
      sharedByUserId: owner.userId,
    });
    await insertTestAgentLink(camille?.id ?? "", organizationId, { boards: [one] });
    await insertTestAgentLink(camille?.id ?? "", organizationId, { whole: true });
    expect(await agents()).toBe(2);
    expect((await list(guestClient)).json.data[0]?.figures).toMatchObject({ boards: 2, agents: 2 });

    await db.delete(shares).where(eq(shares.boardId, one));
    expect(await agents()).toBe(1);
    await db.update(boardRows).set({ archivedAt: new Date() }).where(eq(boardRows.id, two));
    expect(await agents()).toBe(0);

    const editor = await insertTestUser({ email: "editor@test.dev" });
    await addTestMember(organizationId, editor.id, "editor");
    await insertTestAgentLink(editor.id, organizationId, { boards: [two] });
    expect(await agents()).toBe(0);
    await db.update(boardRows).set({ archivedAt: null }).where(eq(boardRows.id, two));
    expect(await agents()).toBe(2);
  });

  it("PRJ-09: counts each organization's own agents, in as many statements for five projects as for one", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const other = await signUpWithOrganization(app, "ailleurs@test.dev", "Ailleurs");
    await create(other.client, { name: "Autre", logo: POMELO_LOGO });
    await insertTestAgentLink(other.userId, other.organizationId, { whole: true });
    await create(owner.client, { name: "Un", logo: POMELO_LOGO });
    const agents = async () =>
      (await list(owner.client)).json.data.map((project) => project.figures.agents);
    expect(await agents()).toEqual([0]);
    await insertTestAgentLink(owner.userId, owner.organizationId, { whole: true });
    const one = await countStatements(agents);
    for (const name of ["Deux", "Trois", "Quatre", "Cinq"])
      await create(owner.client, { name, logo: POMELO_LOGO });
    expect(await countStatements(agents)).toBe(one);
    expect(await agents()).toEqual([1, 1, 1, 1, 1]);
  });
});

describe("the organization's bound", () => {
  it("refuses a project past the organization's live projects, and counts no archived one", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const rows = Array.from({ length: PROJECT_LIMITS.perOrganization }, (_, i) => ({
      organizationId: owner.organizationId,
      name: `Projet ${i}`,
      logoColor: "#ff7a45",
    }));
    await db.insert(projects).values(rows);
    const refused = await create(owner.client, { name: "Un de trop", logo: POMELO_LOGO });
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("PROJECT_LIMIT_REACHED");
    await db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.name, "Projet 0"));
    expect((await create(owner.client, { name: "Un de plus", logo: POMELO_LOGO })).status).toBe(
      201,
    );
  });
});

describe("a project deleted", () => {
  it("waits in the archives, answers no one, and comes back with its shares", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const pomelo = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    const camille = await guestOn(owner.client, { kind: "project", id: pomelo.id });
    const deleted = await owner.client.send(`/api/v1/projects/${pomelo.id}`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
    expect((await list(owner.client)).json.data).toEqual([]);
    expect((await owner.client.call(`/api/v1/projects/${pomelo.id}`)).status).toBe(404);
    expect((await list(camille)).json.data).toEqual([]);
    const [entry] = await db
      .select()
      .from(archiveEntries)
      .where(and(eq(archiveEntries.kind, "project"), eq(archiveEntries.subjectId, pomelo.id)));
    expect(entry?.label).toBe("Pomelo");

    const restored = await owner.client.call(`/api/v1/archives/${entry?.id}/restore`, {});
    expect(restored.status).toBe(200);
    expect((await list(camille)).json.data.map((project) => project.name)).toEqual(["Pomelo"]);
  });

  it("deleted for good, takes its shares with it, and a guest left with none leaves the organization", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const pomelo = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    await guestOn(owner.client, { kind: "project", id: pomelo.id });
    await owner.client.send(`/api/v1/projects/${pomelo.id}`, { method: "DELETE" });
    const [entry] = await db.select().from(archiveEntries);
    const purged = await owner.client.send(`/api/v1/archives/${entry?.id}`, { method: "DELETE" });
    expect(purged.status).toBe(204);
    expect(await db.select().from(projects)).toHaveLength(0);
    expect(await db.select().from(shares)).toHaveLength(0);
    expect(await db.select().from(member).where(eq(member.role, "guest"))).toHaveLength(0);
  });

  it("deleted for good, leaves alone a guest it took no share from, one whose shares are being handed over", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const pomelo = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    // A guest whose acceptance is written and whose shares are not handed over yet: no share.
    const julian = await insertTestUser({ email: "julian@test.dev" });
    await addTestMember(owner.organizationId, julian.id, "guest");
    await owner.client.send(`/api/v1/projects/${pomelo.id}`, { method: "DELETE" });
    const [entry] = await db.select().from(archiveEntries);
    await owner.client.send(`/api/v1/archives/${entry?.id}`, { method: "DELETE" });
    expect(await db.select().from(member).where(eq(member.userId, julian.id))).toHaveLength(1);
  });

  it("shares on a project are read through it: its name, and refused once it is archived", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const pomelo = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    const grant = grantAccess(owner.organizationId, "member");
    expect(
      await accessOf(grant, personReach(owner.userId), { kind: "project", id: pomelo.id }),
    ).toBe("edit");
    const listed = await owner.client.call<Answer<SharesDTO>>(
      `/api/v1/projects/${pomelo.id}/shares`,
    );
    expect(listed.status).toBe(200);
    await owner.client.send(`/api/v1/projects/${pomelo.id}`, { method: "DELETE" });
    expect(
      await accessOf(grant, personReach(owner.userId), { kind: "project", id: pomelo.id }),
    ).toBeNull();
  });
});

describe("a project's design rules (rules.md)", () => {
  const put = (client: RealAuthClient, id: string, body: unknown) =>
    client.call<Answer<{ text: string; sha256: string | null }>>(
      `/api/v1/projects/${id}/rules`,
      body,
      { "idempotency-key": crypto.randomUUID() },
      "PUT",
    );
  const get = (client: RealAuthClient, id: string) =>
    client.call<Answer<{ text: string; sha256: string | null }>>(`/api/v1/projects/${id}/rules`);

  it("AGT-13: are none, written, changed against the text read, then taken away, the project's revision kept", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const { id } = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    expect((await get(owner.client, id)).json.data).toEqual({
      path: "rules.md",
      text: "",
      sha256: null,
    } as never);
    const first = await put(owner.client, id, { text: "- Un seul orange.", base: null });
    expect(first.status).toBe(200);
    // Read as none, they were written meanwhile.
    expect((await put(owner.client, id, { text: "- Zéro.", base: null })).status).toBe(412);
    const base = first.json.data.sha256;
    expect((await put(owner.client, id, { text: "- Deux.", base })).status).toBe(200);
    const stale = await put(owner.client, id, { text: "- Trois.", base });
    expect([stale.status, stale.json.code]).toEqual([412, "REVISION_CHANGED"]);
    expect((await get(owner.client, id)).json.data.text).toBe("- Deux.");
    expect((await put(owner.client, id, { text: "" })).json.data.sha256).toBeNull();
    const [row] = await db.select().from(projects).where(eq(projects.id, id));
    expect([row?.rules, row?.revision]).toEqual([null, 1]);
    const entries = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "project.rules_written"));
    // That they were written, never their words.
    expect(JSON.stringify(entries)).not.toContain("orange");
    expect(entries).toHaveLength(3);
  });

  it("AGT-13: hold 4096 bytes, not characters", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const { id } = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    expect((await put(owner.client, id, { text: "é".repeat(2048) })).status).toBe(200);
    expect((await put(owner.client, id, { text: `${"é".repeat(2048)}a` })).status).toBe(400);
  });

  it("AGT-13: are written by who may edit the project, read by who it is open to, never by a board's guest", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const { id } = (await create(owner.client, { name: "Pomelo", logo: POMELO_LOGO })).json.data;
    await put(owner.client, id, { text: "- Un seul orange." });
    const viewer = await memberAs(owner.organizationId, "viewer");
    expect((await get(viewer, id)).status).toBe(200);
    expect((await put(viewer, id, { text: "- Rouge." })).status).toBe(403);
    const maquettes = crypto.randomUUID();
    boards.set(maquettes, { projectId: id, name: "Maquettes app", archived: false });
    const camille = await guestOn(owner.client, { kind: "board", id: maquettes });
    expect((await camille.call(`/api/v1/projects/${id}`)).status).toBe(200);
    expect((await get(camille, id)).status).toBe(404);
    expect((await put(camille, id, { text: "- Rouge." })).status).toBe(403);
    await db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, id));
    expect((await get(owner.client, id)).status).toBe(404);
    expect((await put(owner.client, id, { text: "- Rouge." })).status).toBe(404);
  });
});

describeIsolation(projectsIsolation);
