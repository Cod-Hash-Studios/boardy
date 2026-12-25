import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { EditRequestAnswerDTO } from "@app/types/modules/access/dto";
import { and, eq } from "drizzle-orm";
import { notifications } from "../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { addTestMember, insertTestUser } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { RealAuthClient, signedIn, signUpWithOrganization } from "../../helpers/real-auth";
import { createTestApp } from "../../helpers/test-app";

/**
 * SHR-10 to SHR-13 (`docs/features/access/sharing.md`): who reads a board by its public link asks to
 * change it, signed in; told what opens already, what waits for their address, or that the request
 * went to those who may share it.
 */
const app = createTestApp();

type Answer<T> = ApiResponse<T> & { code?: string };

// A request tells its people by email too: jobs enqueued in its transaction.
sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
});

/** Nathaniel's board, its public link on, and an editor and a viewer of his organization. */
async function world() {
  const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
  const project = await owner.client.call<Answer<{ id: string }>>("/api/v1/projects", {
    name: "Pomelo",
    logo: { color: "#ff7a45" },
  });
  const board = (
    await owner.client.call<Answer<{ id: string }>>(
      `/api/v1/projects/${project.json.data.id}/boards`,
      { name: "Maquettes app" },
    )
  ).json.data;
  const link = await owner.client.call<Answer<{ token: string }>>(
    `/api/v1/boards/${board.id}/public-link`,
    { enabled: true },
    {},
    "PUT",
  );
  const editor = await insertTestUser({ email: "julian@test.dev", name: "Julian" });
  await addTestMember(owner.organizationId, editor.id, "editor");
  const viewer = await insertTestUser({ email: "jerome@test.dev", name: "Jérôme" });
  await addTestMember(owner.organizationId, viewer.id, "viewer");
  const projectId = project.json.data.id;
  return { owner, projectId, boardId: board.id, token: link.json.data.token, editor, viewer };
}

const ask = (client: RealAuthClient, token: string) =>
  client.call<Answer<EditRequestAnswerDTO>>("/api/v1/edit-requests", { token });

const toldOf = (userId: string) =>
  db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, "edit_request")));

describe("asking to change a board read by its public link", () => {
  it("SHR-13: a stranger's request is told to who may share the board, once; asked again, it says so", async () => {
    const { owner, boardId, token, editor, viewer } = await world();
    const camille = await signedIn(app, "camille@test.dev");
    const first = await ask(camille, token);
    expect(first.status).toBe(200);
    expect(first.json.data).toEqual({ status: "requested", already: false });
    const told = await toldOf(owner.userId);
    expect(told).toHaveLength(1);
    expect(told[0]?.params).toMatchObject({ boardId, email: "camille@test.dev" });
    expect(await toldOf(editor.id)).toHaveLength(1);
    // A viewer shares nothing: they are not asked.
    expect(await toldOf(viewer.id)).toHaveLength(0);
    const again = await ask(camille, token);
    expect(again.json.data).toEqual({ status: "requested", already: true });
    expect(await toldOf(owner.userId)).toHaveLength(1);
  });

  it("SHR-11: who may already change the board is sent to it", async () => {
    const { token, boardId } = await world();
    const julian = await signedIn(app, "julian@test.dev");
    expect((await ask(julian, token)).json.data).toEqual({ status: "open", boardId });
  });

  it("SHR-12: an invitation waiting for the address is offered first", async () => {
    const { owner, token, projectId } = await world();
    const shared = await owner.client.call<Answer<{ id: string }>>("/api/v1/shares", {
      target: { kind: "project", id: projectId },
      email: "camille@test.dev",
      access: "comment",
    });
    expect(shared.status).toBe(201);
    const camille = await signedIn(app, "camille@test.dev");
    const answer = (await ask(camille, token)).json.data;
    expect(answer).toMatchObject({
      status: "invited",
      invitations: [{ organization: "Cod'Hash" }],
    });
  });

  it("a link turned off asks no one, and nobody signed out asks", async () => {
    const { owner, boardId, token } = await world();
    const anyone = new RealAuthClient(app);
    expect((await ask(anyone, token)).status).toBe(401);
    await owner.client.call(`/api/v1/boards/${boardId}/public-link`, { enabled: false }, {}, "PUT");
    const camille = await signedIn(app, "camille@test.dev");
    const off = await ask(camille, token);
    expect(off.status).toBe(404);
    expect(off.json.code).toBe("BOARD_NOT_FOUND");
  });

  it("a link of an archived project asks no one", async () => {
    const { owner, projectId, token } = await world();
    const camille = await signedIn(app, "camille@test.dev");
    await owner.client.send(`/api/v1/projects/${projectId}`, { method: "DELETE" });
    const refused = await ask(camille, token);
    expect(refused.status).toBe(404);
    expect(refused.json.code).toBe("BOARD_NOT_FOUND");
    expect(await toldOf(owner.userId)).toHaveLength(0);
  });
});
