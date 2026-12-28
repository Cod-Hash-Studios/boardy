import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { LandingDTO } from "@app/types/modules/access/dto";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import type { CurrentStartDTO, StartDTO, StartReference } from "@app/types/modules/start/dto";
import { START_LIMITS } from "@app/types/modules/start/limits";
import { eq } from "drizzle-orm";
import { boards, organization, projects, starts, user } from "../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { describeIsolation } from "../../helpers/isolation";
import { type RealAuthClient, signedIn, signUpWithOrganization } from "../../helpers/real-auth";
import { createTestApp } from "../../helpers/test-app";
import { startIsolation } from "./start.isolation";

/** `start`: what a person nobody invited wants to make, kept until their agent draws it (STA). */
const app = createTestApp();

const WORDS = "A landing page for a cargo bike, quiet and green. With a big photo.";

beforeEach(async () => {
  await resetDb();
  useRealAuth();
});
afterEach(clearTestUser);

const begin = (client: RealAuthClient, words = WORDS, name = "Nate Hart") =>
  client.call<ApiResponse<StartDTO> & { code?: string }>("/api/v1/start", { words, name });

const current = async (client: RealAuthClient) =>
  (await client.call<ApiResponse<CurrentStartDTO>>("/api/v1/start")).json.data.start;

const change = (client: RealAuthClient, body: Record<string, unknown>) =>
  client.call<ApiResponse<StartDTO> & { code?: string }>("/api/v1/start", body, {}, "PATCH");

const leave = (client: RealAuthClient) =>
  client.call<{ code?: string }>("/api/v1/start", undefined, {}, "DELETE");

const link = (url: string): StartReference => ({ kind: "link", id: crypto.randomUUID(), url });

describe("a start begun", () => {
  it("STA-01 and STA-04: finishes the onboarding and makes the organization, the project and the board, named", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    expect(await current(nate)).toBeNull();

    const begun = await begin(nate);

    expect(begun.status).toBe(201);
    const start = begun.json.data;
    expect(start).toMatchObject({ step: "references", words: WORDS, references: [] });
    expect(start.board.name).toBe("Landing page for a cargo bike");
    const [made] = await db.select().from(organization);
    expect(made).toMatchObject({ id: start.organizationId, name: "Nate's studio" });
    expect((await db.select().from(projects)).map((row) => row.name)).toEqual([start.board.name]);
    const landing = await nate.call<ApiResponse<LandingDTO>>("/api/v1/landing");
    expect(landing.json.data).toEqual({ kind: "organization", id: start.organizationId });
    const board = await nate.call<ApiResponse<BoardDTO>>(`/api/v1/boards/${start.board.id}`);
    expect(board.json.data).toMatchObject({ name: start.board.name, myAccess: "edit" });
    expect((await db.select().from(user))[0]?.name).toBe("Nate Hart");
  });

  it("begins once: a second one is refused and makes nothing", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    await begin(nate);
    const again = await begin(nate, "Something else entirely");
    expect({ status: again.status, code: again.json.code }).toEqual({
      status: 409,
      code: "ONBOARDING_DONE",
    });
    expect((await db.select().from(boards)).length).toBe(1);
  });

  it("refuses who was invited, whose own page waits for them, and writes nothing", async () => {
    const owner = await signUpWithOrganization(app, "owner@test.dev", "Atelier");
    await owner.client.call("/api/auth/organization/invite-member", {
      email: "julian@test.dev",
      role: "editor",
      organizationId: owner.organizationId,
    });
    const julian = await signedIn(app, "julian@test.dev");
    const refused = await begin(julian);
    expect({ status: refused.status, code: refused.json.code }).toEqual({
      status: 409,
      code: "START_INVITED",
    });
    expect((await db.select().from(starts)).length).toBe(0);
    expect((await db.select().from(organization)).length).toBe(1);
  });

  it("refuses no words, or more than an agent is sent", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    expect((await begin(nate, " ")).status).toBe(400);
    expect((await begin(nate, "a".repeat(START_LIMITS.words + 1))).status).toBe(400);
    expect((await db.select().from(starts)).length).toBe(0);
  });
});

describe("a start picked up", () => {
  it("STA-14: gives back the same step, words and references from another sign-in", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    await begin(nate);
    const references: StartReference[] = [
      {
        kind: "library",
        id: crypto.randomUUID(),
        picture: "sc-si-bike",
        keep: ["title", "green"],
      },
      link("https://example.com/a-page"),
      { kind: "image", id: crypto.randomUUID(), name: "chair.png" },
    ];
    await change(nate, { step: "app", words: "A bike shop", references });

    const elsewhere = await signedIn(app, "nate@test.dev");
    expect(await current(elsewhere)).toMatchObject({
      step: "app",
      words: "A bike shop",
      references,
    });
  });

  it("STA-06: takes https addresses alone, and no more references than a start holds", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    await begin(nate);
    for (const url of ["http://example.com", "javascript:alert(1)", "file:///etc/hosts", "nope"])
      expect((await change(nate, { references: [link(url)] })).status).toBe(400);
    const many = Array.from({ length: START_LIMITS.references + 1 }, () =>
      link("https://example.com"),
    );
    expect((await change(nate, { references: many })).status).toBe(400);
    expect((await current(nate))?.references).toEqual([]);
  });

  it("STA-16: once left it never comes back, and is changed no more", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    await begin(nate);
    expect((await leave(nate)).status).toBe(204);
    expect(await current(nate)).toBeNull();
    const late = await change(nate, { step: "agent" });
    expect({ status: late.status, code: late.json.code }).toEqual({
      status: 404,
      code: "START_NOT_FOUND",
    });
    expect((await leave(nate)).status).toBe(204);
  });

  it("goes with its board: archived, there is nothing to go on with", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    const { board } = (await begin(nate)).json.data;
    await db.update(boards).set({ archivedAt: new Date() }).where(eq(boards.id, board.id));
    expect(await current(nate)).toBeNull();
    expect((await change(nate, { step: "app" })).json.code).toBe("START_NOT_FOUND");
  });

  it("is nobody's else: another person reads, changes and ends their own alone", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    await begin(nate);
    const lea = await signedIn(app, "lea@test.dev");
    expect(await current(lea)).toBeNull();
    expect((await change(lea, { words: "Mine now" })).status).toBe(404);
    expect((await leave(lea)).status).toBe(204);
    await begin(lea, "A bakery", "Léa");
    await leave(lea);
    expect(await current(nate)).toMatchObject({ words: WORDS, step: "references" });
  });

  it("is never offered to who had finished the onboarding before", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    await nate.call("/api/v1/onboarding", { name: "Nate", organizationName: "Cod'Hash" });
    expect(await current(nate)).toBeNull();
  });

  it("goes with its person's account", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    await begin(nate);
    await db.delete(user).where(eq(user.email, "nate@test.dev"));
    expect((await db.select().from(starts)).length).toBe(0);
  });
});

describe("another start", () => {
  const again = (client: RealAuthClient, organizationId: string, words: string) =>
    client.call<ApiResponse<StartDTO> & { code?: string }>(
      "/api/v1/start/again",
      { words },
      { "x-organization-id": organizationId },
    );

  it("STA-25: makes a project and a board more, and takes the place of the one that went on", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    const first = (await begin(nate)).json.data;
    await change(nate, { references: [link("https://example.com")], step: "app" });

    const other = await again(nate, first.organizationId, "An app that lends tools");

    expect(other.status).toBe(201);
    expect(other.json.data).toMatchObject({
      step: "references",
      words: "An app that lends tools",
      references: [],
      organizationId: first.organizationId,
    });
    expect(await current(nate)).toEqual(other.json.data);
    expect((await db.select().from(boards)).map(({ id }) => id).sort()).toEqual(
      [first.board.id, other.json.data.board.id].sort(),
    );
  });

  it("STA-25: goes on again for who left theirs for good", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    const { organizationId } = (await begin(nate)).json.data;
    await leave(nate);
    expect(await current(nate)).toBeNull();
    await again(nate, organizationId, "An app that lends tools");
    expect((await current(nate))?.words).toBe("An app that lends tools");
  });

  it("is refused in an organization that is not theirs, and writes nothing", async () => {
    const nate = await signedIn(app, "nate@test.dev");
    await begin(nate);
    const owner = await signUpWithOrganization(app, "owner@test.dev", "Atelier");
    const before = (await db.select().from(boards)).length;
    const refused = await again(nate, owner.organizationId, "An app that lends tools");
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await db.select().from(boards)).length).toBe(before);
    expect((await current(nate))?.words).toBe(WORDS);
  });
});

describeIsolation(startIsolation);
