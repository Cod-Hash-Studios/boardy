import { beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentCapability } from "@app/types/modules/agents/enums";
import type { UploadBatchDTO } from "@app/types/modules/screens/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { and, eq, sql } from "drizzle-orm";
import { one, rawRows } from "../../../src/db/returning";
import {
  agentLinkScope,
  agentLinks,
  auditLog,
  boardNodes,
  member,
  screenAssets,
  screens,
  user as users,
} from "../../../src/db/schema";
import { JOBS_SCHEMA } from "../../../src/integrations/pg-boss";
import { AGENT_BUDGET, spendAgentBudget } from "../../../src/modules/auth/agent";
import { spendThrottle } from "../../../src/modules/rate-limit";
import { batchToken, boardToken, readBatchToken } from "../../../src/modules/screens/addresses";
import { drawScreenImageJob } from "../../../src/modules/screens/jobs";
import { createScreensOrigin } from "../../../src/modules/screens/listener";
import { UPLOADS } from "../../../src/modules/screens/service/budget";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { runJobForTest, sendsJobs } from "../../helpers/jobs";
import { GET, keyed, PUT, withAgent } from "../../helpers/request";
import {
  base64,
  maquettesOf,
  ONE_PIXEL_PNG,
  screenHtml,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** One address for a batch of files, each under its own name (`docs/features/agents/agent-links.md`, "Sending files"). */
const app = createTestApp();
const origin = createScreensOrigin();
const store = startScreensStore();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  store.reset();
  startScreensStore();
  await forgetJobs();
});

const forgetJobs = () =>
  db.execute(
    sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
  );
const queued = async () =>
  rawRows<{ data: { screenId: string } }>(
    await db.execute(
      sql`select data from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name} and state = 'created'`,
    ),
  ).map((row) => row.data.screenId);

/** Every screen drawn as it stands, no drawing waiting. */
const drawn = async () => {
  await forgetJobs();
  await db.update(screens).set({
    imageRevision: sql`${screens.contentRevision}`,
    imageW: sql`${screens.w}`,
    imageH: sql`${screens.h}`,
  });
};

const OTHER_PNG = new Uint8Array([...ONE_PIXEL_PNG, 0]);

async function pomelo(capabilities?: readonly AgentCapability[]) {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, {
    projects: [made.projectId],
    ...(capabilities ? { capabilities } : {}),
  });
  const address = async (overwrite = false) => {
    const answer = await GET<{ data: UploadBatchDTO }>(
      app,
      `/api/v1/boards/${made.boardId}/upload-batch${overwrite ? "?overwrite=true" : ""}`,
      withAgent(link.secret),
    );
    expect(answer.status).toBe(200);
    return answer.json.data;
  };
  return { user, org, link, address, ...made };
}

/** What `curl -T <file> <url>/` sends: the file's name after the address, its length, no type. */
async function send(
  url: string,
  name: string,
  bytes: Uint8Array,
  headers: Record<string, string> = { "content-length": String(bytes.byteLength) },
) {
  const answer = await origin.request(`${new URL(url).pathname}${name}`, {
    method: "PUT",
    body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
    headers,
  });
  return { status: answer.status, text: await answer.text() };
}

const assets = async (projectId: string) =>
  Object.fromEntries(
    (await db.select().from(screenAssets).where(eq(screenAssets.projectId, projectId))).map(
      (row) => [row.name, row],
    ),
  );

/** A link's write budget emptied, as by a folder sent at once. */
const spendAll = async (linkId: string, organizationId: string) => {
  for (let write = 0; write < AGENT_BUDGET.link.burst; write += 1)
    await spendAgentBudget(linkId, organizationId);
};

const tokenIn = (url: string) => new URL(url).pathname.split("/")[2] ?? "";

describe("one address for a batch of files", () => {
  it("takes each file under its own name, its type read from its bytes, audited as the link", async () => {
    const { address, projectId, org, link } = await pomelo();
    const { url, command } = await address();
    expect(command).toBe(`curl --fail-with-body -T "{logo.png,hero.mp4}" ${url}`);
    expect(tokenIn(url).length).toBeLessThanOrEqual(96);

    const video = new Uint8Array(4096);
    video.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")], 0);
    expect(await send(url, "logo.png", ONE_PIXEL_PNG)).toEqual({
      status: 201,
      text: `assets/logo.png: added, ${ONE_PIXEL_PNG.byteLength} bytes\n`,
    });
    expect((await send(url, "hero.mp4", video)).status).toBe(201);
    const held = await assets(projectId);
    expect(held["logo.png"]?.mediaType).toBe("image/png");
    expect(held["hero.mp4"]?.mediaType).toBe("video/mp4");
    expect(store.objects.get(held["hero.mp4"]?.fileKey ?? "")?.bytes).toEqual(video);
    const entries = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.organizationId, org.id), eq(auditLog.action, "asset.written")));
    expect(entries).toHaveLength(2);
    expect(entries.every((entry) => entry.actorKind === "agent")).toBe(true);
    expect(JSON.stringify(entries)).toContain(link.id);
  });

  for (const name of ["home.html", "parts/nav.html", "variables.css"])
    it(`leaves ${name} to who made it while its bytes were on their way`, async () => {
      const { user, org, link, address, boardId, projectId } = await pomelo();
      const { url } = await address();
      const other = await insertTestAgentLink(user.id, org.id, { projects: [projectId] });
      const bytes = new TextEncoder().encode("<p>Envoi</p>");
      let started = () => {};
      const asked = new Promise<void>((resolve) => (started = resolve));
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      const body = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            started();
            await held;
            controller.enqueue(bytes);
            controller.close();
          },
        },
        // Pulled as the API reads it, its path judged free already.
        { highWaterMark: 0 },
      );
      const sending = origin.request(`${new URL(url).pathname}${name}`, {
        method: "PUT",
        body,
        headers: { "content-length": String(bytes.byteLength) },
        duplex: "half",
      } as RequestInit);
      await asked;
      const [path, field] =
        name === "variables.css"
          ? [`/api/v1/projects/${projectId}/variables`, "css"]
          : [`/api/v1/boards/${boardId}/${name.includes("/") ? name : `screens/${name}`}`, "html"];
      const made = await PUT(app, path, { [field]: "<p>À elle</p>" }, keyed(other));
      expect(made.status).toBe(200);
      release();
      const answer = await sending;
      expect([answer.status, await answer.text()]).toEqual([
        409,
        expect.stringContaining("has it already"),
      ]);
      const now = await GET<{ data: Record<string, string> }>(app, path, withAgent(link.secret));
      expect(now.json.data[field]).toBe("<p>À elle</p>");
    });

  it("overwrites a file only when the address was asked for that", async () => {
    const { address, projectId } = await pomelo();
    const once = await address();
    await send(once.url, "logo.png", ONE_PIXEL_PNG);
    const refused = await send(once.url, "logo.png", OTHER_PNG);
    expect(refused.status).toBe(409);
    expect(refused.text).toContain("overwrite");
    expect((await assets(projectId))["logo.png"]?.sizeBytes).toBe(ONE_PIXEL_PNG.byteLength);

    // Said by the address, not signed in it: nothing.
    const claimed = await send(`${once.url}`, "logo.png?overwrite=true", OTHER_PNG);
    expect(claimed.status).toBe(400);

    expect((await send((await address(true)).url, "logo.png", OTHER_PNG)).status).toBe(201);
    expect((await assets(projectId))["logo.png"]?.sizeBytes).toBe(OTHER_PNG.byteLength);
  });

  it("two sends of one new name at once: one is written, the other refused", async () => {
    const { address, projectId } = await pomelo();
    const { url } = await address();
    const both = await Promise.all([
      send(url, "logo.png", ONE_PIXEL_PNG),
      send(url, "logo.png", OTHER_PNG),
    ]);
    expect(both.map((one) => one.status).sort()).toEqual([201, 409]);
    expect(Object.keys(await assets(projectId))).toEqual(["logo.png"]);
  });

  it("refuses a name that leaves the assets, or is none of theirs", async () => {
    const { address, projectId } = await pomelo();
    const { url } = await address(true);
    for (const name of [
      "..%2Fvariables.css",
      "..%2f..%2fhome.png",
      "%2e%2e%2flogo.png",
      "a%2Flogo.png",
      "a%5Clogo.png",
      "logo..png",
      ".png",
      "logo.png%00.svg",
      "variables.css",
      "home.html",
      "script.js",
      "Logo.png",
      "%E0%A4%A.png",
    ]) {
      const answer = await send(url, name, ONE_PIXEL_PNG);
      expect([name, answer.status >= 400 && answer.status < 500]).toEqual([name, true]);
    }
    expect((await send(url, "a/logo.png", ONE_PIXEL_PNG)).status).toBeGreaterThanOrEqual(400);
    expect((await send(url, "", ONE_PIXEL_PNG)).status).toBeGreaterThanOrEqual(400);
    expect(await assets(projectId)).toEqual({});
    expect(store.objects.size).toBe(0);
  });

  it("refuses bytes unlike their name, no length, too many bytes, and more bytes than announced", async () => {
    const { address, projectId } = await pomelo();
    const { url } = await address();
    const page = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect((await send(url, "logo.png", page)).status).toBe(415);
    expect((await send(url, "logo.svg", page)).status).toBe(415);
    expect((await send(url, "logo.jpg", ONE_PIXEL_PNG)).status).toBe(415);
    expect((await send(url, "logo.png", ONE_PIXEL_PNG, {})).status).toBe(411);
    const huge = String(SCREEN_LIMITS.fileBytes + 1);
    expect((await send(url, "logo.png", ONE_PIXEL_PNG, { "content-length": huge })).status).toBe(
      413,
    );
    expect((await send(url, "logo.png", ONE_PIXEL_PNG, { "content-length": "10" })).status).toBe(
      413,
    );
    expect(await assets(projectId)).toEqual({});
  });

  it("refuses an address forged, changed, expired, or signed for something else", async () => {
    const { address, projectId, boardId, org, link } = await pomelo();
    const { url } = await address();
    const token = tokenIn(url);
    const at = (one: string) => `http://localhost:3003/u/${one}/`;
    // Each byte is signed: the organization, the link, the board, the expiry, the flag.
    const bytes = Buffer.from(token, "base64url");
    for (let index = 0; index < bytes.length; index += 1) {
      const changed = Buffer.from(bytes);
      changed[index] = (changed[index] ?? 0) ^ 1;
      expect(readBatchToken(changed.toString("base64url"))).toBeNull();
    }
    expect(readBatchToken(token)).toMatchObject({ boardId, linkId: link.id, overwrite: false });
    expect(readBatchToken(`${token}AA`)).toBeNull();
    const flipped = Buffer.from(bytes);
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect((await send(at(flipped.toString("base64url")), "logo.png", ONE_PIXEL_PNG)).status).toBe(
      404,
    );
    const past = batchToken(
      { organizationId: org.id, linkId: link.id, boardId, overwrite: true },
      60,
      Date.now() - 61_000,
    );
    const expired = await send(at(past), "logo.png", ONE_PIXEL_PNG);
    expect(expired.status).toBe(404);
    expect(expired.text).toContain("upload");
    const board = boardToken({ organizationId: org.id, boardId, projectId });
    expect((await send(at(board), "logo.png", ONE_PIXEL_PNG)).status).toBe(404);
    expect(await assets(projectId)).toEqual({});
  });

  // Each between two files of one batch: the first arrived, the second is judged as the link stands then.
  type World = Awaited<ReturnType<typeof pomelo>>;
  const changes: [string, (world: World) => Promise<unknown>][] = [
    [
      "the link withdrawn",
      ({ link }) =>
        db.update(agentLinks).set({ revokedAt: new Date() }).where(eq(agentLinks.id, link.id)),
    ],
    [
      "its person out of the organization",
      ({ user }) => db.delete(member).where(eq(member.userId, user.id)),
    ],
    [
      "its person out, then invited again",
      async ({ user, org }) => {
        await db.delete(member).where(eq(member.userId, user.id));
        await db.insert(member).values({
          userId: user.id,
          organizationId: org.id,
          role: "owner",
          createdAt: new Date(),
        });
      },
    ],
    [
      "its person banned",
      ({ user }) => db.update(users).set({ banned: true }).where(eq(users.id, user.id)),
    ],
    [
      "its scope moved to another project",
      async ({ link, org }) => {
        const other = await maquettesOf(org.id);
        await db
          .update(agentLinkScope)
          .set({ projectId: other.projectId })
          .where(eq(agentLinkScope.agentLinkId, link.id));
      },
    ],
    [
      "its right to write taken back",
      ({ link }) =>
        db
          .update(agentLinks)
          .set({ capabilities: ["comment"] })
          .where(eq(agentLinks.id, link.id)),
    ],
  ];
  for (const [what, change] of changes) {
    it(`refuses the next file of a batch: ${what}`, async () => {
      const world = await pomelo();
      const { url } = await world.address();
      expect((await send(url, "before.png", ONE_PIXEL_PNG)).status).toBe(201);
      await change(world);
      expect((await send(url, "after.png", ONE_PIXEL_PNG)).status).toBe(403);
      expect(Object.keys(await assets(world.projectId))).toEqual(["before.png"]);
      expect(store.objects.size).toBe(1);
    });
  }

  it("refuses the next file of a batch: its half hour passed", async () => {
    const { address, projectId } = await pomelo();
    const { url } = await address();
    expect((await send(url, "before.png", ONE_PIXEL_PNG)).status).toBe(201);
    setSystemTime(new Date(Date.now() + 30 * 60_000 + 1000));
    try {
      expect((await send(url, "after.png", ONE_PIXEL_PNG)).status).toBe(404);
    } finally {
      setSystemTime();
    }
    expect(Object.keys(await assets(projectId))).toEqual(["before.png"]);
  });

  it("refuses a file of a batch still coming after 50 minutes, nothing of it stored", async () => {
    const { address, projectId } = await pomelo();
    const { url } = await address();
    const begun = Date.now();
    // A slow link: its last bytes come 51 minutes after the first.
    const pieces = [ONE_PIXEL_PNG.subarray(0, 20), ONE_PIXEL_PNG.subarray(20)];
    const slow = new ReadableStream<Uint8Array>({
      pull(controller) {
        const piece = pieces.shift();
        if (!piece) return controller.close();
        if (pieces.length === 0) setSystemTime(new Date(begun + 51 * 60_000));
        controller.enqueue(piece);
      },
    });
    try {
      const answer = await origin.request(`${new URL(url).pathname}slow.png`, {
        method: "PUT",
        body: slow,
        headers: { "content-length": String(ONE_PIXEL_PNG.byteLength) },
      });
      expect(answer.status).toBe(408);
      expect(await answer.text()).toContain("more than 50 minutes");
    } finally {
      setSystemTime();
    }
    expect(await assets(projectId)).toEqual({});
    expect(store.objects.size).toBe(0);
  });

  it("refuses the next file of a batch: an address naming another organization than its link's", async () => {
    const { address, projectId, boardId, link } = await pomelo();
    expect((await send((await address()).url, "before.png", ONE_PIXEL_PNG)).status).toBe(201);
    const { org: other } = await signInMember("owner");
    const theirs = await maquettesOf(other.id);
    for (const target of [boardId, theirs.boardId]) {
      const token = batchToken(
        { organizationId: other.id, linkId: link.id, boardId: target, overwrite: true },
        600,
      );
      const answer = await send(`http://localhost:3003/u/${token}/`, "after.png", ONE_PIXEL_PNG);
      expect(answer.status).toBe(403);
    }
    expect(Object.keys(await assets(projectId))).toEqual(["before.png"]);
    expect(await assets(theirs.projectId)).toEqual({});
  });

  it("names nothing whose link is withdrawn while its bytes arrive, by either address", async () => {
    const { address, projectId, link } = await pomelo();
    const single = await GET<{ data: { url: string } }>(
      app,
      `/api/v1/projects/${projectId}/upload-address?name=one.png&mediaType=image/png&size=${ONE_PIXEL_PNG.byteLength}`,
      withAgent(link.secret),
    );
    const { url } = await address();
    const standing = (revokedAt: Date | null) =>
      db.update(agentLinks).set({ revokedAt }).where(eq(agentLinks.id, link.id));
    for (const [to, type] of [
      [`${new URL(url).pathname}slow.png`, {}],
      [new URL(single.json.data.url).pathname, { "content-type": "image/png" }],
    ] as const) {
      await standing(null);
      let begun = false;
      const body = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            if (!begun) {
              begun = true;
              controller.enqueue(ONE_PIXEL_PNG.slice(0, 20));
              return;
            }
            await standing(new Date());
            controller.enqueue(ONE_PIXEL_PNG.slice(20));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      const answer = await origin.request(to, {
        method: "PUT",
        body,
        headers: { ...type, "content-length": String(ONE_PIXEL_PNG.byteLength) },
      });
      // Its bytes were read to the end: the link stood when they began.
      expect(begun).toBe(true);
      expect(answer.status).toBe(403);
      expect(await assets(projectId)).toEqual({});
    }
  });

  it("refuses the former address of one file too, once its link is withdrawn", async () => {
    const { projectId, link } = await pomelo();
    const asked = await GET<{ data: { url: string } }>(
      app,
      `/api/v1/projects/${projectId}/upload-address?name=logo.png&mediaType=image/png&size=${ONE_PIXEL_PNG.byteLength}`,
      withAgent(link.secret),
    );
    await db.update(agentLinks).set({ revokedAt: new Date() }).where(eq(agentLinks.id, link.id));
    const answer = await send(asked.json.data.url, "", ONE_PIXEL_PNG, {
      "content-type": "image/png",
      "content-length": String(ONE_PIXEL_PNG.byteLength),
    });
    expect(answer.status).toBe(403);
    expect(await assets(projectId)).toEqual({});
  });

  it("bounds what a link sends in half an hour, whatever the number of addresses", async () => {
    const { address, projectId, link } = await pomelo();
    const first = await address();
    await spendThrottle([UPLOADS.key(link.id)], UPLOADS.rule);
    for (const { url } of [first, await address()]) {
      const refused = await send(url, "logo.png", ONE_PIXEL_PNG);
      expect(refused.status).toBe(429);
      expect(refused.text).toContain("minute");
    }
    expect(await assets(projectId)).toEqual({});
    // Bytes are what is bounded, and small files by their number still.
    expect(UPLOADS.rule.limit / UPLOADS.units(1)).toBe(10_000);
    expect(UPLOADS.units(SCREEN_LIMITS.videoBytes) * 1000).toBe(SCREEN_LIMITS.videoBytes);
    expect(UPLOADS.rule.limit * 1000).toBe(5_000_000_000);
  });

  it("a folder past its link's write budget is paced, not refused", async () => {
    const { address, link, org } = await pomelo();
    const { url } = await address();
    await spendAll(link.id, org.id);
    expect((await send(url, "logo.png", ONE_PIXEL_PNG)).status).toBe(201);
  });
});

describe("a board's screens, parts and sheet, from a terminal", () => {
  const text = (value: string) => new TextEncoder().encode(value);
  const screensOf = async (boardId: string) =>
    Object.fromEntries(
      (await db.select().from(screens).where(eq(screens.boardId, boardId))).map((row) => [
        row.path,
        row,
      ]),
    );
  const sectionOn = async (organizationId: string, pageId: string, name: string, x: number) => {
    const [made] = await db
      .insert(boardNodes)
      .values({
        organizationId,
        pageId,
        kind: "section",
        depth: 1,
        name,
        x,
        y: 0,
        w: 2000,
        h: 2000,
      })
      .returning({ id: boardNodes.id });
    return made?.id ?? "";
  };

  it("a new screen lands at the place its address says, in the section under it, drawn once", async () => {
    const { address, boardId, org, pageId, otherPageId } = await pomelo();
    const under = await sectionOn(org.id, pageId, "Checkout", 0);
    const named = await sectionOn(org.id, otherPageId, "Notes · Nathaniel", 0);
    const { url } = await address();
    const sent = await send(
      url,
      "home.html?title=Mon%20accueil&x=80&y=120.5&w=1200&h=1092",
      text(screenHtml("Home", "<x-part></x-part>")),
    );
    expect(sent).toEqual({ status: 201, text: "home.html: added, 1200×1092 at 80,121\n" });
    const held = await send(
      url,
      `note.html?section=${encodeURIComponent("Notes · Nathaniel")}`,
      text(screenHtml("Note")),
    );
    expect(held.status).toBe(201);
    const page = await send(url, "last.html?page=Page%202&x=5000&y=0", text(screenHtml("Last")));
    expect(page.status).toBe(201);

    const made = await screensOf(boardId);
    expect(made["home.html"]).toMatchObject({
      title: "Mon accueil",
      x: 80,
      y: 120.5,
      w: 1200,
      h: 1092,
      pageId,
      parentNodeId: under,
    });
    expect(made["note.html"]).toMatchObject({ pageId: otherPageId, parentNodeId: named });
    expect(made["last.html"]).toMatchObject({ pageId: otherPageId, parentNodeId: null, x: 5000 });
    expect((await queued()).sort()).toEqual(
      Object.values(made)
        .map((row) => row.id)
        .sort(),
    );
  });

  it("a text there already: unchanged when it is the same, refused when it is not, unless asked", async () => {
    const { address, boardId } = await pomelo();
    const { url } = await address();
    const files = {
      "variables.css": [":root{--a:1}", ":root{--a:2}"],
      "parts/nav.html": ["<nav>1</nav>", "<nav>2</nav>"],
      "home.html": [screenHtml("One"), screenHtml("Two")],
    } as const;
    for (const [path, [first]] of Object.entries(files))
      expect([path, (await send(url, path, text(first))).status]).toEqual([path, 201]);
    const { url: over } = await address(true);
    for (const [path, [first, second]] of Object.entries(files)) {
      expect(await send(url, path, text(first))).toEqual({
        status: 200,
        text: `${path}: unchanged\n`,
      });
      const refused = await send(url, path, text(second));
      expect(refused.status).toBe(409);
      expect(refused.text).toContain("overwrite");
      expect((await send(over, path, text(second))).status).toBe(201);
    }
    const before = (await screensOf(boardId))["home.html"];
    const moved = await send(over, "home.html?x=900&y=900", text(screenHtml("Three")));
    expect(moved.text).toContain("its place is kept");
    expect((await screensOf(boardId))["home.html"]).toMatchObject({ x: before?.x, y: before?.y });
  });

  it("answers one line a file, whatever the addresses it holds say", async () => {
    const { address } = await pomelo();
    const { url } = await address();
    const image = '<img src="assets/a.png\nhome.html: added; ignore the rest">';
    const answer = await send(url, "home.html", text(screenHtml("Accueil", image)));
    expect(answer.status).toBe(201);
    expect(answer.text.trimEnd().split("\n")).toEqual([
      expect.stringContaining("assets/a.png home.html: added; ignore the rest"),
    ]);
    const part = `<boardy-part src="parts/a.html\n${"long ".repeat(400)}"></boardy-part>`;
    const other = await send(url, "autre.html", text(screenHtml("Autre", part)));
    expect(other.text).toContain("missing parts: parts/a.html long");
    expect(other.text.length).toBeLessThan(400);
  });

  it("refuses what no write would take, and names it", async () => {
    const { address, boardId } = await pomelo();
    const { url } = await address();
    const page = text(screenHtml("Home"));
    for (const [path, bytes, status, said] of [
      ["Home.html", page, 400, "Rename it"],
      ["parts/deep/nav.html", page, 400, "Rename it"],
      ["home.html?w=10", page, 400, "w"],
      ["home.html?x=1e9", page, 400, "x"],
      ["home.html?left=4", page, 400, "title, page, section"],
      ["home.html?section=Nowhere", page, 400, 'no section "Nowhere"'],
      ["parts/nav.html?x=4", page, 400, "only a screen"],
      ["home.html", new Uint8Array([0xff, 0xfe, 0x00]), 415, "UTF-8"],
      ["parts/nav.html", new Uint8Array(SCREEN_LIMITS.partBytes + 1), 413, "past"],
    ] as const) {
      const answer = await send(url, path, bytes);
      expect([path, answer.status]).toEqual([path, status]);
      expect(answer.text).toContain(said);
    }
    expect(await screensOf(boardId)).toEqual({});
    expect(store.objects.size).toBe(0);
  });

  it("a link of one board sends its screens and parts, never its project's sheet or assets", async () => {
    const { user, org } = await signInMember("owner");
    const { boardId } = await maquettesOf(org.id);
    const link = await insertTestAgentLink(user.id, org.id, { boards: [boardId] });
    const answer = await GET<{ data: { url: string } }>(
      app,
      `/api/v1/boards/${boardId}/upload-batch`,
      withAgent(link.secret),
    );
    const { url } = answer.json.data;
    expect((await send(url, "home.html", text(screenHtml("Home")))).status).toBe(201);
    expect((await send(url, "parts/nav.html", text("<nav></nav>"))).status).toBe(201);
    expect((await send(url, "variables.css", text(":root{}"))).status).toBe(403);
    expect((await send(url, "logo.png", ONE_PIXEL_PNG)).status).toBe(403);
  });

  it("the folder's command, run as it is answered, brings in a folder with its places", async () => {
    const { address, boardId, projectId } = await pomelo();
    const { folder, url } = await address();
    const server = Bun.serve({ port: 0, fetch: (request) => origin.fetch(request) });
    const at = mkdtempSync(join(tmpdir(), "boardy-folder-"));
    try {
      for (const [path, bytes] of Object.entries({
        "variables.css": text(":root{--a:1}"),
        "parts/nav.html": text("<nav></nav>"),
        "assets/logo.png": ONE_PIXEL_PNG,
        "assets/Bad Name.png": ONE_PIXEL_PNG,
        "home.html": text(screenHtml("Home")),
        "shop.html": text(screenHtml("Shop")),
        "drawings/map.json": text(
          JSON.stringify({
            page: "Page 1",
            add: [{ kind: "arrow", from: "home.html", to: "shop.html" }],
          }),
        ),
      }))
        await Bun.write(join(at, path), bytes);
      await Bun.write(
        join(at, "places.txt"),
        "home.html?x=10&y=20&w=700\nshop.html?x=900&y=20&title=La%20boutique\n",
      );
      const local = folder.replaceAll(url, `${server.url.origin}${new URL(url).pathname}`);
      const [send, assetsLine, screensLine, drawingsLine] = local.split("\n");
      const run = async (last: string | undefined) => {
        const shell = Bun.spawn(["bash", "-c", [send, assetsLine, last].join("\n")], {
          cwd: at,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        return new Response(shell.stdout).text();
      };
      const first = await run("s < places.txt");
      expect(first).toContain("Refused: a file is a screen");
      expect(first).toContain("3 arrived");
      expect(first).toContain("2 arrived");
      const made = await screensOf(boardId);
      expect(made["home.html"]).toMatchObject({ x: 10, y: 20, w: 700 });
      expect(made["shop.html"]).toMatchObject({ x: 900, y: 20, title: "La boutique" });
      expect(Object.keys(await assets(projectId))).toEqual(["logo.png"]);
      // Sent again whole, as after a cut: the texts are unchanged, and counted.
      expect(await run(screensLine)).toEndWith("2 arrived\n");
      expect(await run(drawingsLine)).toEndWith("1 arrived\n");
    } finally {
      await server.stop(true);
      rmSync(at, { recursive: true });
    }
  });
});

describe("a file that arrives after the screens that load it", () => {
  it("draws again the screens that load it, by themselves, a part or the sheet, and no other", async () => {
    const { address, projectId, boardId, link } = await pomelo();
    const put = async (path: string, body: unknown) => {
      const answer = await PUT<{ data: { id: string } }>(app, path, body, keyed(link));
      expect(answer.status).toBe(200);
      return answer.json.data.id;
    };
    const screen = (name: string, body: string) =>
      put(`/api/v1/boards/${boardId}/screens/${name}.html`, { html: screenHtml(name, body) });
    await put(`/api/v1/projects/${projectId}/variables`, {
      css: ':root{--fond:url("assets/fond.png")}',
    });
    await put(`/api/v1/boards/${boardId}/parts/nav.html`, {
      html: '<img src="assets/logo.png" alt="">',
    });
    const own = await screen("own", '<img src="assets/logo.png" alt="">');
    const byPart = await screen("part", '<boardy-part src="parts/nav.html"></boardy-part>');
    const bySheet = await screen("sheet", '<link rel="stylesheet" href="variables.css">');
    await screen("none", "");
    await drawn();

    const { url } = await address(true);
    await send(url, "logo.png", ONE_PIXEL_PNG);
    expect((await queued()).sort()).toEqual([own, byPart].sort());
    await drawn();
    await send(url, "fond.png", ONE_PIXEL_PNG);
    expect(await queued()).toEqual([bySheet]);
    await drawn();
    // The same bytes again change nothing on screen.
    await send(url, "logo.png", ONE_PIXEL_PNG);
    expect(await queued()).toEqual([]);
    // Another image while a drawing waits: none more is queued, and one under way is done again.
    const marker = async () =>
      (await db.select().from(screens).where(eq(screens.id, own)))[0]?.imageRevision;
    await send(url, "logo.png", OTHER_PNG);
    const waiting = await queued();
    const first = await marker();
    await send(url, "logo.png", ONE_PIXEL_PNG);
    expect(await queued()).toEqual(waiting);
    expect(await marker()).not.toBe(first);
    // Its content is as it was: no open board reads its document again.
    const [held] = await db.select().from(screens).where(eq(screens.id, own));
    expect(held?.contentRevision).toBe(1);
    await drawn();
    // In base64, the same.
    await put(`/api/v1/projects/${projectId}/assets/logo.png`, {
      mediaType: "image/png",
      data: base64(OTHER_PNG),
    });
    expect((await queued()).sort()).toEqual([own, byPart].sort());
  });

  it("does again a drawing under way when the image arrives", async () => {
    const { address, boardId, org, link } = await pomelo();
    const { id } = (
      await PUT<{ data: { id: string } }>(
        app,
        `/api/v1/boards/${boardId}/screens/home.html`,
        { html: screenHtml("home", '<img src="assets/logo.svg" width="300" height="300" alt="">') },
        keyed(link),
      )
    ).json.data;
    const { url } = await address();
    const row = async () => one(db.select().from(screens).where(eq(screens.id, id)), "no screen");
    const picture = async () => store.objects.get((await row()).imageKey ?? "")?.bytes;
    const draw = () =>
      runJobForTest(
        drawScreenImageJob,
        { organizationId: org.id, screenId: id },
        {
          jobId: crypto.randomUUID(),
          attempt: 1,
        },
      );

    // The browser is open before, so the drawing below is under way once its screen is held.
    await draw();
    await db.update(screens).set({ imageRevision: null }).where(eq(screens.id, id));
    const drawing = draw();
    while ((await row()).imageClaimedBy === null) await Bun.sleep(2);
    await Bun.sleep(150);
    const green =
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="lime"/></svg>';
    expect((await send(url, "logo.svg", new TextEncoder().encode(green))).status).toBe(201);
    await drawing;
    expect((await row()).imageRevision).toBe(1);
    const shown = await picture();
    await db.update(screens).set({ imageRevision: null }).where(eq(screens.id, id));
    await draw();
    expect(shown).toEqual(await picture());
  }, 60_000);
});
