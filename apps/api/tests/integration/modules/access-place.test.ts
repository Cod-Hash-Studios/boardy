import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { TargetPlaceDTO } from "@app/types/modules/access/dto";
import type { Access, TargetKind } from "@app/types/modules/access/enums";
import { and, eq } from "drizzle-orm";
import { boards, member, organization, projects, shares } from "../../../src/db/schema";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestOrganization,
  insertTestUser,
  removeMembership,
  type TestOrganization,
  type TestUser,
} from "../../helpers/factories";
import { GET, withAgent, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/**
 * Where a project or a board is, for a link that names it alone (decision 0039): its organization,
 * told to whoever may open it and to no one else. A stranger reads the same answer for a board that
 * exists and for one that never did, in as many statements.
 */
const app = createTestApp();

let person: TestUser;
/** Where the person is, and the other of their organizations, which holds the board. */
let here: TestOrganization;
let there: TestOrganization;
let projectId: string;
let boardId: string;

const place = (kind: TargetKind, id: string, options = withAuth()) =>
  GET<ApiResponse<TargetPlaceDTO> & { code?: string }>(
    app,
    `/api/v1/${kind}s/${id}/organization`,
    options,
  );

/** A refusal without what names the request itself. */
async function refusalOf(kind: TargetKind, id: string) {
  const { status, json, raw } = await place(kind, id);
  const { requestId: _own, instance: _too, ...said } = json as unknown as Record<string, unknown>;
  const headers = [...raw.headers.keys()].filter((name) => name !== "x-request-id").sort();
  return { status, said, headers };
}

const signIn = (user: TestUser, organizationId: string | null) =>
  setTestUser(user, createTestSession(user.id, { activeOrganizationId: organizationId }));

async function shareWith(user: TestUser, target: { projectId: string; boardId?: string }) {
  await addTestMember(there.id, user.id, "guest");
  const [held] = await db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.userId, user.id), eq(member.organizationId, there.id)));
  const access: Access = "view";
  await db.insert(shares).values({
    organizationId: there.id,
    memberId: held?.id ?? "",
    access,
    sharedByUserId: person.id,
    ...target,
  });
}

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  person = await insertTestUser();
  here = await insertTestOrganization(person.id);
  there = await insertTestOrganization(person.id, "viewer");
  const [project] = await db
    .insert(projects)
    .values({ organizationId: there.id, name: "Ailleurs", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  projectId = project?.id ?? "";
  const [board] = await db
    .insert(boards)
    .values({ organizationId: there.id, projectId, name: "Maquettes" })
    .returning({ id: boards.id });
  boardId = board?.id ?? "";
  await signIn(person, here.id);
});

describe("where a project or a board is", () => {
  it("is told to a member of its organization, whichever their session holds", async () => {
    for (const [kind, id] of [
      ["project", projectId],
      ["board", boardId],
    ] as const) {
      const { status, json } = await place(kind, id);
      expect(status).toBe(200);
      expect(json.data).toEqual({ organizationId: there.id });
    }
    await signIn(person, null);
    expect((await place("board", boardId)).json.data).toEqual({ organizationId: there.id });
  });

  it("is told to a guest of the board alone, never of the project's other boards", async () => {
    const [sibling] = await db
      .insert(boards)
      .values({ organizationId: there.id, projectId, name: "Pas partagé" })
      .returning({ id: boards.id });
    const guest = await insertTestUser();
    await shareWith(guest, { projectId, boardId });
    await signIn(guest, null);
    expect((await place("board", boardId)).json.data).toEqual({ organizationId: there.id });
    // Told in the words of a board that never was: the guest does not learn that this one is there.
    const nowhere = await refusalOf("board", crypto.randomUUID());
    expect(nowhere.status).toBe(404);
    expect(await refusalOf("board", sibling?.id ?? "")).toEqual(nowhere);
    expect(await refusalOf("project", projectId)).toEqual(nowhere);
  });

  it("answers a stranger as it answers for what never existed, in as many statements", async () => {
    const stranger = await insertTestUser();
    const own = await insertTestOrganization(stranger.id);
    await signIn(stranger, own.id);
    for (const [kind, id] of [
      ["project", projectId],
      ["board", boardId],
    ] as const) {
      const foreign = await refusalOf(kind, id);
      expect(foreign).toMatchObject({ status: 404, said: { code: "TARGET_NOT_FOUND" } });
      expect(await refusalOf(kind, crypto.randomUUID())).toEqual(foreign);
      const reads = await countStatements(() => place(kind, id));
      expect(await countStatements(() => place(kind, crypto.randomUUID()))).toBe(reads);
    }
  });

  it("is no longer told once the person left, the board was archived or its organization deleted", async () => {
    await db.update(boards).set({ archivedAt: new Date() }).where(eq(boards.id, boardId));
    expect(await refusalOf("board", boardId)).toEqual(
      await refusalOf("board", crypto.randomUUID()),
    );
    await db.update(boards).set({ archivedAt: null }).where(eq(boards.id, boardId));
    expect((await place("board", boardId)).status).toBe(200);

    await db
      .update(organization)
      .set({ deletedAt: new Date() })
      .where(eq(organization.id, there.id));
    expect((await place("board", boardId)).status).toBe(404);
    await db.update(organization).set({ deletedAt: null }).where(eq(organization.id, there.id));
    expect((await place("board", boardId)).status).toBe(200);

    await removeMembership(person.id, there.id);
    expect((await place("board", boardId)).status).toBe(404);
    expect((await place("project", projectId)).status).toBe(404);
  });

  it("is closed to an agent link, whose organization is its own", async () => {
    const link = await insertTestAgentLink(person.id, there.id, { whole: true });
    expect((await place("board", boardId, withAgent(link.secret))).status).toBe(401);
    expect((await place("board", "not-an-id")).status).toBe(400);
  });
});
