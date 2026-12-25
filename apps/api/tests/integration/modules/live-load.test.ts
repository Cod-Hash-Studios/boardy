import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { LiveEvent } from "@app/types/modules/live/dto";
import { LIVE_LIMITS } from "@app/types/modules/live/limits";
import { boardPages, boards, projects } from "../../../src/db/schema";
import { clearTestUser, setTestUser, TEST_AUTH_COOKIE } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestOrganization,
  insertTestUser,
} from "../../helpers/factories";
import { type Heard, heard, postMoves } from "../../helpers/live";
import { createTestApp } from "../../helpers/test-app";

/** `live` at its size: 50 people on one board, each moving at the cursor's rate (NFR). */
const app = createTestApp();

const PEOPLE = 50;
const MOVES_EACH = 20;

const rooms: Heard<LiveEvent>[] = [];

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

afterEach(async () => {
  for (const room of rooms.splice(0)) await room.close();
});

async function openAs(boardId: string): Promise<Heard<LiveEvent>> {
  const left = new AbortController();
  const raw = await app.request(`http://localhost/api/v1/boards/${boardId}/live`, {
    method: "POST",
    headers: {
      cookie: TEST_AUTH_COOKIE,
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: "{}",
    signal: left.signal,
  });
  const room = await heard<LiveEvent>(raw, left);
  rooms.push(room);
  return room;
}

describe("live at 50 on one board", () => {
  it("carries every cursor to the 49 others within the frame's coalescing, at 20 a second each", async () => {
    const owner = await insertTestUser({ name: "Personne 0" });
    const org = await insertTestOrganization(owner.id, "owner");
    const [project] = await db
      .insert(projects)
      .values({ organizationId: org.id, name: "Pomelo", logoColor: "#ff7a45" })
      .returning({ id: projects.id });
    const [board] = await db
      .insert(boards)
      .values({ organizationId: org.id, projectId: project?.id ?? "", name: "Maquettes app" })
      .returning({ id: boards.id });
    const [page] = await db
      .insert(boardPages)
      .values({ organizationId: org.id, boardId: board?.id ?? "", name: "Page 1", position: 0 })
      .returning({ id: boardPages.id });
    const boardId = board?.id ?? "";
    const pageId = page?.id ?? "";
    const people: { room: Heard<LiveEvent>; key: string; connection: string }[] = [];
    for (let i = 0; i < PEOPLE; i++) {
      const person = i === 0 ? owner : await insertTestUser({ name: `Personne ${i}` });
      if (i > 0) await addTestMember(org.id, person.id, "editor");
      await setTestUser(person, createTestSession(person.id, { activeOrganizationId: org.id }));
      const room = await openAs(boardId);
      const joined = await room.next();
      if (joined?.type !== "joined" || joined.key === null) throw new Error("not joined");
      people.push({ room, key: joined.key, connection: joined.connection });
    }
    // Each room collects what it hears, as a tab draws it.
    const last = people.map(() => new Map<string, number>());
    const reading = people.map(({ room }, i) =>
      room.until((event) => {
        if (event.type === "moved" && event.cursor) {
          last[i]?.set(event.connection, event.cursor.x);
          return (
            last[i]?.size === PEOPLE - 1 &&
            [...(last[i]?.values() ?? [])].every((x) => x === MOVES_EACH)
          );
        }
        return false;
      }),
    );
    const started = performance.now();
    let refused = 0;
    await Promise.all(
      people.map(async ({ key }) => {
        for (let step = 1; step <= MOVES_EACH; step++) {
          const answer = await postMoves(app, {
            key,
            pageId,
            cursor: { x: step, y: step },
            drag: null,
          });
          if (answer.status !== 204) refused++;
          await Bun.sleep(LIVE_LIMITS.sendEveryMs);
        }
      }),
    );
    const sentAll = performance.now();
    await Promise.race([
      Promise.all(reading),
      Bun.sleep(10_000).then(() => {
        throw new Error("not every room heard every last cursor within 10 s");
      }),
    ]);
    const heardAll = performance.now();
    expect(refused).toBe(0);
    for (const heardBy of last) expect(heardBy.size).toBe(PEOPLE - 1);
    process.stdout.write(
      `live: ${PEOPLE} people × ${MOVES_EACH} moves sent in ${(sentAll - started).toFixed(0)} ms, the last heard by all ${(heardAll - sentAll).toFixed(0)} ms after\n`,
    );
    expect(heardAll - sentAll).toBeLessThan(2000);
  }, 60_000);
});
