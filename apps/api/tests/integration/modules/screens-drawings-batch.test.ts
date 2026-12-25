import { beforeEach, describe, expect, it } from "bun:test";
import type { AgentCapability } from "@app/types/modules/agents/enums";
import type { UploadBatchDTO } from "@app/types/modules/screens/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq } from "drizzle-orm";
import {
  agentLinks,
  boardFiles,
  boardNodes,
  boardPages,
  boards,
  screens,
} from "../../../src/db/schema";
import { createScreensOrigin } from "../../../src/modules/screens/listener";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestAgentLink, insertTestZone } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { GET, withAgent } from "../../helpers/request";
import { maquettesOf, ONE_PIXEL_PNG, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** A file of drawings in a folder sent (`docs/features/agents/agent-links.md`, "Sending files"). */
const app = createTestApp();
const origin = createScreensOrigin();
startScreensStore();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

async function pomelo(capabilities: readonly AgentCapability[] = ["write_screens", "arrange"]) {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, {
    projects: [made.projectId],
    capabilities,
  });
  const answer = await GET<{ data: UploadBatchDTO }>(
    app,
    `/api/v1/boards/${made.boardId}/upload-batch`,
    withAgent(link.secret),
  );
  const path = new URL(answer.json.data.url).pathname;
  return { org, link, path, ...made };
}

const encoded = (text: string) => new TextEncoder().encode(text);
const file = (add: unknown[], page = "Page 1") => encoded(JSON.stringify({ page, add }));
const note = (text: string, more: object = {}) => ({ kind: "text", text, x: 0, y: 0, ...more });

async function send(path: string, name: string, body: Uint8Array | ReadableStream, length = 0) {
  const bytes = body instanceof Uint8Array ? body.byteLength : length;
  const answer = await origin.request(`${path}${name}`, {
    method: "PUT",
    body: body instanceof Uint8Array ? new Blob([body as Uint8Array<ArrayBuffer>]) : body,
    headers: { "content-length": String(bytes) },
    duplex: "half",
  } as RequestInit);
  return { status: answer.status, text: (await answer.text()).trim() };
}

const nodesOn = (pageId: string) =>
  db.select().from(boardNodes).where(eq(boardNodes.pageId, pageId));

describe("a file of drawings sent with a folder", () => {
  it("AGT-16: is refused to a link that may not arrange, and nothing is drawn", async () => {
    const { path, pageId } = await pomelo(["write_screens"]);
    const sent = await send(path, "drawings/map.json", file([note("Une")]));
    expect(sent.status).toBe(403);
    expect(await nodesOn(pageId)).toHaveLength(0);
  });

  it("AGT-16: draws on a page of its own board alone", async () => {
    const { path, org, projectId } = await pomelo();
    const [other] = await db
      .insert(boards)
      .values({ organizationId: org.id, projectId, name: "Autre" })
      .returning({ id: boards.id });
    const [page] = await db
      .insert(boardPages)
      .values({ organizationId: org.id, boardId: other?.id ?? "", name: "Là", position: 0 })
      .returning({ id: boardPages.id });
    for (const called of [page?.id ?? "", "Là"]) {
      const sent = await send(path, "drawings/map.json", file([note("Une")], called));
      expect(sent.status).toBe(400);
    }
    expect(await nodesOn(page?.id ?? "")).toHaveLength(0);
  });

  it("AGT-16: names nothing once its link is withdrawn while its bytes arrive", async () => {
    const { path, link, pageId } = await pomelo();
    const bytes = file([note("Une")]);
    let begun = false;
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          if (!begun) {
            begun = true;
            controller.enqueue(bytes.slice(0, 10));
            return;
          }
          await db
            .update(agentLinks)
            .set({ revokedAt: new Date() })
            .where(eq(agentLinks.id, link.id));
          controller.enqueue(bytes.slice(10));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const sent = await send(path, "drawings/map.json", body, bytes.byteLength);
    expect(begun).toBe(true);
    expect(sent.status).toBe(403);
    expect(await nodesOn(pageId)).toHaveLength(0);
  });

  it("AGT-18: refuses what is no file of drawings, its field named, and draws none of it", async () => {
    const { path, pageId } = await pomelo();
    const refused: [Uint8Array, number, string][] = [
      [encoded("{"), 400, "no JSON"],
      [encoded(JSON.stringify({ page: "Page 1", add: [note("a")], remove: [] })), 400, "remove"],
      [file([note("a"), note("b", { x: "loin" })]), 400, "add.1.x"],
      [file([{ kind: "arrow", from: "absent.html", to: { x: 0, y: 0 } }]), 400, "add.0.from"],
      [file(Array.from({ length: 1001 }, () => note("a"))), 400, "add"],
      [new Uint8Array(SCREEN_LIMITS.drawingsBytes + 1), 413, "past 1 MB"],
    ];
    for (const [bytes, status, said] of refused) {
      const sent = await send(path, "drawings/map.json", bytes);
      expect([said, sent.status, sent.text.includes(said)]).toEqual([said, status, true]);
    }
    expect((await send(path, "drawings/Map.json", file([note("a")]))).status).toBe(400);
    expect(await nodesOn(pageId)).toHaveLength(0);
  });

  it("AGT-17: aims an arrow at a screen sent before it and at an `as` of the file, and draws once however often it is sent", async () => {
    const { path, pageId } = await pomelo();
    expect((await send(path, "home.html", encoded(screenHtml("Home")))).status).toBe(201);
    const bytes = file([
      { kind: "arrow", from: "home.html", to: "card" },
      { kind: "shape", shape: "rectangle", as: "card", x: 900, y: 0, w: 200, h: 100 },
    ]);
    expect(await send(path, "drawings/map.json", bytes)).toEqual({
      status: 201,
      text: "drawings/map.json: added, 2 drawings",
    });
    expect(await send(path, "drawings/map.json", bytes)).toEqual({
      status: 200,
      text: "drawings/map.json: unchanged",
    });
    const nodes = await nodesOn(pageId);
    expect(nodes).toHaveLength(2);
    const arrow = nodes.find((node) => node.object?.kind === "arrow")?.object;
    const card = nodes.find((node) => node.object?.kind === "shape");
    const [home] = await db.select().from(screens).where(eq(screens.path, "home.html"));
    expect(arrow).toMatchObject({ kind: "arrow", fromId: home?.id, toId: card?.id });
  });

  it("AGT-17: sent again with more in it, draws what is new alone", async () => {
    const { path, pageId } = await pomelo();
    const first = [note("Une"), note("Une"), note("Deux")];
    expect((await send(path, "drawings/map.json", file(first))).text).toBe(
      "drawings/map.json: added, 3 drawings",
    );
    // Another order, and one more: neither draws the others again.
    const more = [note("Trois"), ...first];
    expect(await send(path, "drawings/map.json", file(more))).toEqual({
      status: 201,
      text: "drawings/map.json: added, 1 drawing; 3 there already",
    });
    expect(await nodesOn(pageId)).toHaveLength(4);
  });

  it("AGT-17: sent twice at once, draws one of each", async () => {
    const { path, pageId } = await pomelo();
    const bytes = file([note("Une"), note("Deux")]);
    const both = await Promise.all([
      send(path, "drawings/map.json", bytes),
      send(path, "drawings/map.json", bytes),
    ]);
    expect(both.map((one) => one.status).sort()).toEqual([200, 201]);
    expect(await nodesOn(pageId)).toHaveLength(2);
  });

  it("AGT-17: places a project's image once, and says what waits in the archives", async () => {
    const { path, org, pageId } = await pomelo();
    const zone = await insertTestZone(org.id, pageId, { name: "Zone", w: 900, h: 900 });
    expect((await send(path, "logo.png", ONE_PIXEL_PNG)).status).toBe(201);
    const bytes = file([
      { kind: "image", asset: "assets/logo.png", x: 10, y: 10, w: 40, h: 40, into: "Zone" },
    ]);
    expect((await send(path, "drawings/map.json", bytes)).status).toBe(201);
    await db.update(boardNodes).set({ archivedAt: new Date() }).where(eq(boardNodes.id, zone));
    expect((await send(path, "drawings/map.json", bytes)).text).toBe(
      "drawings/map.json: unchanged; 1 wait in the archives with their section",
    );
    expect(await db.select().from(boardFiles)).toHaveLength(1);
  });
});
