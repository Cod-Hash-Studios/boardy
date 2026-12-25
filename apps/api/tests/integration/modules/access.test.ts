import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { LandingDTO, OnboardingDTO, ShareDTO, SharesDTO } from "@app/types/modules/access/dto";
import { HOUR } from "@app/utils/time";
import { and, eq } from "drizzle-orm";
import { personReach } from "../../../src/common/reach";
import { invitation, member, shares, user } from "../../../src/db/schema";
import { grantAccess } from "../../../src/db/tenant";
import * as resend from "../../../src/integrations/resend/client";
import { accessOf, type TargetState, targetsHook } from "../../../src/modules/access";
import { clearTestUser, useRealAuth } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { addTestMember, insertTestUser } from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { RealAuthClient, signedIn, signUpWithOrganization } from "../../helpers/real-auth";
import { createTestApp } from "../../helpers/test-app";
import { accessIsolation } from "./access.isolation";

/** `access`: who may do what on a project or a board, and the shares that make a guest (0027). */
const app = createTestApp();

const POMELO = "00000000-0000-4000-8000-000000000001";
const DOVETAIL = "00000000-0000-4000-8000-000000000002";
const MAQUETTES = "00000000-0000-4000-8000-000000000011";
const PARCOURS = "00000000-0000-4000-8000-000000000012";

/** Stands in for `projects` and `boards`, which fill `targetsHook` once they are built. */
const projects = new Map<string, TargetState>();
const boards = new Map<string, TargetState>();
let restoreTargets: () => void = () => {};
let sent: { to: string; subject: string }[] = [];
let restoreEmail: (() => void)[] = [];

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
  projects.clear();
  boards.clear();
  const before = targetsHook.get();
  targetsHook.set({
    ...before,
    project: async (_grant, id) => projects.get(id) ?? null,
    board: async (_grant, id) => boards.get(id) ?? null,
  });
  restoreTargets = () => targetsHook.set(before);
  sent = [];
  const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
  const send = spyOn(resend, "sendWithResend").mockImplementation(async (message) => {
    sent.push({ to: String(message.to), subject: String(message.subject) });
    return { id: `email_${sent.length}` };
  });
  restoreEmail = [() => configured.mockRestore(), () => send.mockRestore()];
});

afterEach(() => {
  restoreTargets();
  for (const undo of restoreEmail) undo();
});

async function world() {
  const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
  projects.set(POMELO, { projectId: POMELO, name: "Pomelo", archived: false });
  projects.set(DOVETAIL, { projectId: DOVETAIL, name: "Dovetail", archived: false });
  boards.set(MAQUETTES, { projectId: POMELO, name: "Maquettes app", archived: false });
  boards.set(PARCOURS, { projectId: POMELO, name: "Parcours d'inscription", archived: false });
  return { owner, grant: grantAccess(owner.organizationId, "member") };
}

async function share(client: RealAuthClient, body: unknown) {
  return client.call<ApiResponse<ShareDTO> & { code?: string }>("/api/v1/shares", body);
}

describe("accessOf", () => {
  it("reads a member's role as an access on every project, and none for a guest", async () => {
    const { owner, grant } = await world();
    const rows: [string, string | null][] = [];
    for (const role of ["editor", "commenter", "viewer", "guest"] as const) {
      const person = await insertTestUser({ email: `${role}@test.dev` });
      await addTestMember(owner.organizationId, person.id, role);
      rows.push([
        role,
        await accessOf(grant, personReach(person.id), { kind: "project", id: DOVETAIL }),
      ]);
    }
    rows.push([
      "owner",
      await accessOf(grant, personReach(owner.userId), { kind: "project", id: DOVETAIL }),
    ]);
    expect(Object.fromEntries(rows)).toEqual({
      editor: "edit",
      commenter: "comment",
      viewer: "view",
      guest: null,
      owner: "edit",
    });
  });

  it("opens a board to a share on its project, never its project's other boards to a board share", async () => {
    const { owner, grant } = await world();
    await share(owner.client, {
      target: { kind: "board", id: MAQUETTES },
      email: "camille@test.dev",
      access: "comment",
    });
    const camille = await signedIn(app, "camille@test.dev");
    const [pending] = await db.select().from(invitation).where(eq(invitation.role, "guest"));
    await camille.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });
    const { id } = (await camille.call<ApiResponse<{ id: string }>>("/api/v1/me")).json.data;
    expect(await accessOf(grant, personReach(id), { kind: "board", id: MAQUETTES })).toBe(
      "comment",
    );
    expect(await accessOf(grant, personReach(id), { kind: "board", id: PARCOURS })).toBeNull();
    expect(await accessOf(grant, personReach(id), { kind: "project", id: POMELO })).toBeNull();
  });

  it("answers nothing for what waits in the archives, a share or a role notwithstanding", async () => {
    const { owner, grant } = await world();
    projects.set(POMELO, { projectId: POMELO, name: "Pomelo", archived: true });
    expect(
      await accessOf(grant, personReach(owner.userId), { kind: "project", id: POMELO }),
    ).toBeNull();
  });
});

describe("sharing", () => {
  it("SHR-01: an address that is no member gets one guest invitation, the share waiting on it, and an email", async () => {
    const { owner } = await world();
    const answer = await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "Camille@Test.dev",
      access: "comment",
    });
    expect(answer.status).toBe(201);
    expect(answer.json.data).toMatchObject({
      target: { kind: "project", id: POMELO, name: "Pomelo" },
      person: { email: "camille@test.dev" },
      access: "comment",
      pending: true,
    });
    const invitations = await db.select().from(invitation);
    expect(invitations.map((row) => [row.email, row.role])).toEqual([
      ["camille@test.dev", "guest"],
    ]);
    // The sign-in codes go to the same mailbox: the share's own email is the one naming the project.
    expect(sent.filter((mail) => mail.subject.includes("Pomelo")).map((mail) => mail.to)).toEqual([
      "camille@test.dev",
    ]);
  });

  it("SHR-01: a share sent with an idempotency key, as the web sends it, still sends its email once committed", async () => {
    const { owner } = await world();
    const answer = await owner.client.call<ApiResponse<ShareDTO>>(
      "/api/v1/shares",
      { target: { kind: "project", id: POMELO }, email: "camille@test.dev", access: "view" },
      { "idempotency-key": crypto.randomUUID() },
    );
    expect(answer.status).toBe(201);
    expect(sent.filter((mail) => mail.subject.includes("Pomelo")).map((mail) => mail.to)).toEqual([
      "camille@test.dev",
    ]);
  });

  it("SHR-02: a second share to one waiting address follows its invitation, never cancels it", async () => {
    const { owner } = await world();
    for (const target of [
      { kind: "board", id: MAQUETTES },
      { kind: "project", id: DOVETAIL },
    ]) {
      expect(
        (await share(owner.client, { target, email: "camille@test.dev", access: "view" })).status,
      ).toBe(201);
    }
    const invitations = await db.select().from(invitation);
    expect(invitations.map((row) => row.status)).toEqual(["pending"]);
    expect((await db.select().from(shares)).length).toBe(2);
  });

  it("SHR-04: a member is shared with at once, with no invitation, and told by email", async () => {
    const { owner } = await world();
    const julian = await insertTestUser({ email: "julian@test.dev", name: "Julian" });
    await addTestMember(owner.organizationId, julian.id, "viewer");
    const answer = await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "julian@test.dev",
      access: "edit",
    });
    expect(answer.json.data).toMatchObject({
      pending: false,
      person: { name: "Julian" },
      addsNothing: false,
    });
    expect(await db.select().from(invitation)).toEqual([]);
    expect(sent.filter((mail) => mail.subject.includes("Pomelo")).map((mail) => mail.to)).toEqual([
      "julian@test.dev",
    ]);
  });

  it("SHR-04: a share a member's role already covers says it adds nothing, and is recorded all the same", async () => {
    const { owner } = await world();
    const julian = await insertTestUser({ email: "julian@test.dev", name: "Julian" });
    await addTestMember(owner.organizationId, julian.id, "editor");
    const answer = await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "julian@test.dev",
      access: "comment",
    });
    expect(answer.status).toBe(201);
    expect(answer.json.data.addsNothing).toBe(true);
    expect(await db.select().from(shares)).toHaveLength(1);
  });

  it("refuses a share to who may not edit the target, and answers 404 for one out of reach", async () => {
    const { owner } = await world();
    const viewer = await insertTestUser({ email: "viewer@test.dev" });
    await addTestMember(owner.organizationId, viewer.id, "viewer");
    const asViewer = await signedIn(app, "viewer@test.dev");
    const body = { target: { kind: "project", id: POMELO }, email: "x@test.dev", access: "view" };
    expect((await share(asViewer, body)).status).toBe(403);
    const missing = await share(owner.client, {
      ...body,
      target: { kind: "project", id: crypto.randomUUID() },
    });
    expect({ status: missing.status, code: missing.json.code }).toEqual({
      status: 404,
      code: "TARGET_NOT_FOUND",
    });
  });

  it("SHR-07: lists the members by count alone, never a guest among them, and the shares by name", async () => {
    const { owner } = await world();
    const camille = await insertTestUser({ email: "camille@test.dev", name: "Camille" });
    await addTestMember(owner.organizationId, camille.id, "guest");
    await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "camille@test.dev",
      access: "comment",
    });
    const listed = await owner.client.call<ApiResponse<SharesDTO>>(
      `/api/v1/projects/${POMELO}/shares`,
    );
    expect(listed.json.data.members).toEqual({ count: 1 });
    expect(listed.json.data.guests.map((row) => row.person.name)).toEqual(["Camille"]);
  });

  it("SHR-07: a guest reads their own share alone, never the others' addresses", async () => {
    const { owner } = await world();
    for (const name of ["Camille", "Julian"]) {
      const person = await insertTestUser({ email: `${name.toLowerCase()}@test.dev`, name });
      await addTestMember(owner.organizationId, person.id, "guest");
      await share(owner.client, {
        target: { kind: "project", id: POMELO },
        email: `${name.toLowerCase()}@test.dev`,
        access: "comment",
      });
    }
    const camille = await signedIn(app, "camille@test.dev");
    await camille.call("/api/auth/organization/set-active", {
      organizationId: owner.organizationId,
    });
    const listed = await camille.call<ApiResponse<SharesDTO>>(`/api/v1/projects/${POMELO}/shares`);
    expect(listed.status).toBe(200);
    expect(listed.json.data.guests.map((row) => row.person.name)).toEqual(["Camille"]);
  });

  it("SHR-08: the shares a person gave stay once they leave the organization", async () => {
    const { owner, grant } = await world();
    const julian = await insertTestUser({ email: "julian@test.dev", name: "Julian" });
    await addTestMember(owner.organizationId, julian.id, "editor");
    const camille = await insertTestUser({ email: "camille@test.dev", name: "Camille" });
    await addTestMember(owner.organizationId, camille.id, "guest");
    const sharer = await signedIn(app, "julian@test.dev");
    await sharer.call("/api/auth/organization/set-active", {
      organizationId: owner.organizationId,
    });
    const target = { kind: "project", id: POMELO } as const;
    const given = await share(sharer, { target, email: "camille@test.dev", access: "comment" });
    expect(given.status).toBe(201);
    const left = await sharer.call("/api/auth/organization/leave", {
      organizationId: owner.organizationId,
    });
    expect(left.status).toBe(200);
    expect(await accessOf(grant, personReach(camille.id), target)).toBe("comment");
  });

  it("SHR-09: a guest withdrawing their last share leaves the organization", async () => {
    const { owner } = await world();
    const camille = await insertTestUser({ email: "camille@test.dev", name: "Camille" });
    await addTestMember(owner.organizationId, camille.id, "guest");
    const created = await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "camille@test.dev",
      access: "view",
    });
    const guest = await signedIn(app, "camille@test.dev");
    await guest.call("/api/auth/organization/set-active", { organizationId: owner.organizationId });
    const withdrawn = await guest.call(
      `/api/v1/shares/${created.json.data.id}`,
      undefined,
      {},
      "DELETE" as "PATCH",
    );
    expect(withdrawn.status).toBe(204);
    const left = await db
      .select()
      .from(member)
      .where(and(eq(member.userId, camille.id), eq(member.organizationId, owner.organizationId)));
    expect(left).toEqual([]);
  });

  it("SHR-05: another's share is withdrawn by who may share alone, never by one an `edit` share lets change the target", async () => {
    const { owner } = await world();
    const target = { kind: "project", id: POMELO };
    const camille = await insertTestUser({ email: "camille@test.dev", name: "Camille" });
    await addTestMember(owner.organizationId, camille.id, "guest");
    const given = await share(owner.client, { target, email: "camille@test.dev", access: "view" });
    const path = `/api/v1/shares/${given.json.data.id}`;
    const withdraw = async (email: string, at: string) => {
      const client = await signedIn(app, email);
      await client.call("/api/auth/organization/set-active", {
        organizationId: owner.organizationId,
      });
      return client.call<{ code?: string }>(at, undefined, {}, "DELETE" as "PATCH");
    };
    for (const role of ["viewer", "commenter", "guest"] as const) {
      const person = await insertTestUser({ email: `${role}@test.dev`, name: role });
      await addTestMember(owner.organizationId, person.id, role);
      const theirs = await share(owner.client, {
        target,
        email: `${role}@test.dev`,
        access: "edit",
      });
      const refused = await withdraw(`${role}@test.dev`, path);
      expect([role, refused.status, refused.json?.code]).toEqual([role, 403, "FORBIDDEN"]);
      // Their own is theirs to leave, whatever their role (SHR-09).
      const left = await withdraw(`${role}@test.dev`, `/api/v1/shares/${theirs.json.data.id}`);
      expect(left.status).toBe(204);
    }
    // Camille still holds hers, and the place in the organization it gave.
    expect((await db.select().from(shares)).map((row) => row.id)).toEqual([given.json.data.id]);
    expect(await db.select().from(member).where(eq(member.userId, camille.id))).toHaveLength(1);

    const editor = await insertTestUser({ email: "editor@test.dev" });
    await addTestMember(owner.organizationId, editor.id, "editor");
    expect((await withdraw("editor@test.dev", path)).status).toBe(204);
    expect(await db.select().from(shares)).toEqual([]);
  });
});

describe("an invitation whose shares were all withdrawn", () => {
  it("SHR-05: makes no guest of who is shared nothing any more, and stands while one share waits", async () => {
    const { owner } = await world();
    const give = async (id: string, kind = "board") =>
      (
        await share(owner.client, {
          target: { kind, id },
          email: "camille@test.dev",
          access: "view",
        })
      ).json.data.id;
    const [first, second] = [await give(MAQUETTES), await give(PARCOURS)];
    const [pending] = await db.select().from(invitation).where(eq(invitation.role, "guest"));
    const withdraw = (id: string) =>
      owner.client.call(`/api/v1/shares/${id}`, undefined, {}, "DELETE" as "PATCH");
    const statusOf = async () =>
      (
        await db
          .select()
          .from(invitation)
          .where(eq(invitation.id, pending?.id ?? ""))
      )[0]?.status;
    expect((await withdraw(first)).status).toBe(204);
    expect(await statusOf()).toBe("pending");
    expect((await withdraw(second)).status).toBe(204);
    expect(await statusOf()).toBe("canceled");
    const camille = await signedIn(app, "camille@test.dev");
    const accepted = await camille.call("/api/auth/organization/accept-invitation", {
      invitationId: pending?.id,
    });
    expect(accepted.status).toBeGreaterThanOrEqual(400);
    // Shared with anew, a new invitation waits.
    await give(MAQUETTES);
    const waiting = await db.select().from(invitation).where(eq(invitation.status, "pending"));
    expect(waiting).toHaveLength(1);
  });
});

describe("the onboarding and where a sign-in lands", () => {
  it("ONB-01: a maker names themself and a first organization, its owner, in one write", async () => {
    const client = await signedIn(app, "new@test.dev");
    const form = await client.call<ApiResponse<OnboardingDTO>>("/api/v1/onboarding");
    expect(form.json.data.form).toBe("maker");
    expect((await client.call<ApiResponse<LandingDTO>>("/api/v1/landing")).json.data.kind).toBe(
      "onboarding",
    );
    const done = await client.call<ApiResponse<LandingDTO>>("/api/v1/onboarding", {
      name: "Nathaniel",
      organizationName: "Cod'Hash",
    });
    expect(done.json.data.kind).toBe("organization");
    const me = (
      await client.call<ApiResponse<{ name: string; activeOrganizationId: string }>>("/api/v1/me")
    ).json.data;
    expect(me).toMatchObject({ name: "Nathaniel", activeOrganizationId: done.json.data.id });
    const again = await client.call<{ code?: string }>("/api/v1/onboarding", {
      name: "Other",
      organizationName: "Other",
    });
    expect({ status: again.status, code: again.json.code }).toEqual({
      status: 409,
      code: "ONBOARDING_DONE",
    });
  });

  it("ONB-02: refuses a name under 2 characters and writes nothing", async () => {
    const client = await signedIn(app, "new@test.dev");
    const refused = await client.call("/api/v1/onboarding", {
      name: "N",
      organizationName: "Cod'Hash",
    });
    expect(refused.status).toBe(400);
    expect((await client.call<ApiResponse<LandingDTO>>("/api/v1/landing")).json.data.kind).toBe(
      "onboarding",
    );
  });

  it("ONB-03 and AUTH-10: a guest names themself alone, lands on what was shared, no organization made", async () => {
    const { owner } = await world();
    await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "camille@test.dev",
      access: "comment",
    });
    const camille = await signedIn(app, "camille@test.dev");
    const form = (await camille.call<ApiResponse<OnboardingDTO>>("/api/v1/onboarding")).json.data;
    expect(form).toMatchObject({
      form: "share",
      share: {
        by: expect.any(String),
        target: { kind: "project", id: POMELO, name: "Pomelo" },
        access: "comment",
      },
    });
    const done = await camille.call<ApiResponse<LandingDTO>>("/api/v1/onboarding", {
      name: "Camille",
    });
    expect(done.json.data).toEqual({ kind: "project", id: POMELO });
    const roles = await db
      .select({ role: member.role })
      .from(member)
      .where(eq(member.organizationId, owner.organizationId));
    expect(roles.map((row) => row.role).sort()).toEqual(["guest", "owner"]);
    const landing = await camille.call<ApiResponse<LandingDTO>>("/api/v1/landing");
    expect(landing.json.data).toEqual({ kind: "project", id: POMELO });
  });

  it("ONB-06: an invitation into an organization names it, and its page answers it", async () => {
    const { owner } = await world();
    await owner.client.call("/api/auth/organization/invite-member", {
      email: "julian@test.dev",
      role: "editor",
      organizationId: owner.organizationId,
    });
    const julian = await signedIn(app, "julian@test.dev");
    const form = (await julian.call<ApiResponse<OnboardingDTO>>("/api/v1/onboarding")).json.data;
    expect(form).toMatchObject({ form: "invitation", invitation: { organization: "Cod'Hash" } });
    const done = await julian.call<ApiResponse<LandingDTO>>("/api/v1/onboarding", {
      name: "Julian",
    });
    expect(done.json.data.kind).toBe("invitation");
  });

  it("ignores what waits for an address no one verified: the maker's form, no share opened", async () => {
    const { owner } = await world();
    await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "camille@test.dev",
      access: "edit",
    });
    const camille = await signedIn(app, "camille@test.dev");
    await db.update(user).set({ emailVerified: false }).where(eq(user.email, "camille@test.dev"));
    const form = (await camille.call<ApiResponse<OnboardingDTO>>("/api/v1/onboarding")).json.data;
    expect(form.form).toBe("maker");
    expect(form.share).toBeNull();
    const refused = await camille.call<{ code?: string }>("/api/v1/onboarding", {
      name: "Camille",
    });
    expect(refused.json.code).toBe("ORGANIZATION_NAME_REQUIRED");
    expect((await db.select().from(shares))[0]?.memberId).toBeNull();
  });

  it("ONB-06: an invitation accepted before the onboarding leaves a name alone to give", async () => {
    const { owner } = await world();
    await owner.client.call("/api/auth/organization/invite-member", {
      email: "julian@test.dev",
      role: "editor",
      organizationId: owner.organizationId,
    });
    const [pending] = await db.select().from(invitation);
    const julian = await signedIn(app, "julian@test.dev");
    await julian.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });
    const form = (await julian.call<ApiResponse<OnboardingDTO>>("/api/v1/onboarding")).json.data;
    expect(form.form).toBe("name");
    const done = await julian.call<ApiResponse<LandingDTO>>("/api/v1/onboarding", {
      name: "Julian",
    });
    expect(done.json.data).toEqual({ kind: "organization", id: owner.organizationId });
  });

  it("names what the followed link points to, a share's invitation before another's", async () => {
    const { owner } = await world();
    await owner.client.call("/api/auth/organization/invite-member", {
      email: "camille@test.dev",
      role: "editor",
      organizationId: owner.organizationId,
    });
    const other = await signUpWithOrganization(app, "other@test.dev", "Other");
    projects.set(DOVETAIL, { projectId: DOVETAIL, name: "Dovetail", archived: false });
    await share(other.client, {
      target: { kind: "project", id: DOVETAIL },
      email: "camille@test.dev",
      access: "view",
    });
    const [guestInvitation] = await db
      .select()
      .from(invitation)
      .where(eq(invitation.role, "guest"));
    const camille = await signedIn(app, "camille@test.dev");
    const plain = (await camille.call<ApiResponse<OnboardingDTO>>("/api/v1/onboarding")).json.data;
    const followed = (
      await camille.call<ApiResponse<OnboardingDTO>>(
        `/api/v1/onboarding?invitation=${guestInvitation?.id}`,
      )
    ).json.data;
    expect([plain.form, followed.form]).toEqual(["invitation", "share"]);
  });

  it("ONB-08: a guest whose shared item went to the archives gives a name alone, then nothing is open", async () => {
    const { owner } = await world();
    await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "camille@test.dev",
      access: "view",
    });
    projects.set(POMELO, { projectId: POMELO, name: "Pomelo", archived: true });
    const camille = await signedIn(app, "camille@test.dev");
    const form = (await camille.call<ApiResponse<OnboardingDTO>>("/api/v1/onboarding")).json.data;
    expect(form.form).toBe("name");
    const done = await camille.call<ApiResponse<LandingDTO>>("/api/v1/onboarding", {
      name: "Camille",
    });
    expect(done.json.data).toEqual({ kind: "nothing-open", id: null });
  });

  it("AUTH-09: an email's link answers the address it was sent to, while its invitation waits", async () => {
    const { owner } = await world();
    await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "camille@test.dev",
      access: "view",
    });
    const [pending] = await db.select().from(invitation);
    const visitor = new RealAuthClient(app);
    const asked = await visitor.call<ApiResponse<{ email: string }>>(
      `/api/v1/public/invitation-address?invitation=${pending?.id}`,
    );
    expect(asked.json.data).toEqual({ email: "camille@test.dev" });
    const unknown = await visitor.call<{ code?: string }>(
      `/api/v1/public/invitation-address?invitation=${crypto.randomUUID()}`,
    );
    expect({ status: unknown.status, code: unknown.json.code }).toEqual({
      status: 404,
      code: "LINK_NOT_FOUND",
    });
    await db.update(invitation).set({ status: "accepted" });
    const answered = await visitor.call(
      `/api/v1/public/invitation-address?invitation=${pending?.id}`,
    );
    expect(answered.status).toBe(404);
  });

  it("an invitation of the caller's own that ran out says for what and since when, and no other", async () => {
    // 14/12/2026: an invitee whose invitation had run out found a dead link and no word of why.
    const { owner } = await world();
    await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "camille@test.dev",
      access: "view",
    });
    const [sent] = await db.select().from(invitation);
    const camille = await signedIn(app, "camille@test.dev");
    const lapsedOf = (id: string | undefined, client = camille) =>
      client.call<ApiResponse<{ organizationName: string; expiresAt: string }> & { code?: string }>(
        `/api/v1/lapsed-invitations/${id}`,
      );
    expect((await lapsedOf(sent?.id)).json.code).toBe("LINK_NOT_FOUND");
    const ranOut = new Date(Date.now() - HOUR);
    await db.update(invitation).set({ status: "expired", expiresAt: ranOut });
    const answer = await lapsedOf(sent?.id);
    expect(answer.status).toBe(200);
    expect(answer.json.data).toEqual({
      organizationName: "Cod'Hash",
      expiresAt: ranOut.toISOString(),
    });
    // Another address learns nothing of it.
    const other = await signedIn(app, "other@test.dev");
    expect((await lapsedOf(sent?.id, other)).json.code).toBe("LINK_NOT_FOUND");
  });

  it("AUTH-14: an account with no organization and no share left lands on nothing open", async () => {
    const { owner } = await world();
    await share(owner.client, {
      target: { kind: "project", id: POMELO },
      email: "camille@test.dev",
      access: "view",
    });
    const camille = await signedIn(app, "camille@test.dev");
    await camille.call("/api/v1/onboarding", { name: "Camille" });
    await db.delete(shares);
    const landing = await camille.call<ApiResponse<LandingDTO>>("/api/v1/landing");
    expect(landing.json.data).toEqual({ kind: "nothing-open", id: null });
  });
});

describeIsolation(accessIsolation);
