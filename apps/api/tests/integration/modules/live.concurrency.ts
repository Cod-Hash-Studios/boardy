import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { eq } from "drizzle-orm";
import { boards, projects } from "../../../src/db/schema";
import { signInMember, TEST_AUTH_COOKIE } from "../../helpers/auth-mock";
import type { Case } from "../../helpers/concurrency";
import { beside } from "../../helpers/concurrency";
import { db, whileLocked } from "../../helpers/db";
import { heard, postMoves, postVisit, postVisitMoves } from "../../helpers/live";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `live` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** An owner signed in to their organization, its board Maquettes app. */
async function signedInOnBoard() {
  const { user, org } = await signInMember();
  const [project] = await db
    .insert(projects)
    .values({ organizationId: org.id, name: "Pomelo", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  if (!project) throw new Error("no project");
  const [board] = await db
    .insert(boards)
    .values({ organizationId: org.id, projectId: project.id, name: "Maquettes app" })
    .returning({ id: boards.id });
  if (!board) throw new Error("no board");
  return { user, boardId: board.id };
}

async function room(boardId: string) {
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
  return heard<{ type: string; key?: string }>(raw, left);
}

export const LIVE_CASES = {
  "POST /api/v1/boards/{id}/live": {
    // The room's one write is the write budget `auth` spends before it opens.
    name: "a room beside its person's held write budget waits for it, then opens on joined",
    run: async () => {
      const { user, boardId } = await signedInOnBoard();
      // The first room writes the budget's row, which the second's then waits on.
      const first = await room(boardId);
      await first.next();
      await first.close();
      const opened = await beside(
        (tx) => tx`select key from throttle where key = ${`write:${user.id}`} for update`,
        () => room(boardId),
      );
      expect(opened.status).toBe(200);
      expect((await opened.next())?.type).toBe("joined");
      await opened.close();
    },
  },
  "POST /api/v1/live/moves": {
    // A move reaches no row, so a held write budget and a held board leave it waiting on nothing.
    name: "a move beside a held board and write budget waits on neither",
    run: async () => {
      const { user, boardId } = await signedInOnBoard();
      const opened = await room(boardId);
      const joined = await opened.next();
      const answered = await whileLocked(
        async (tx) => {
          await tx`select id from board where id = ${boardId} for update`;
          await tx`select key from throttle where key = ${`write:${user.id}`} for update`;
        },
        () =>
          postMoves(app, {
            key: joined?.key ?? "",
            pageId: crypto.randomUUID(),
            cursor: { x: 1, y: 2 },
            drag: null,
          }),
        { waiters: 0 },
      );
      expect(answered.status).toBe(204);
      await opened.close();
    },
  },
  "POST /api/v1/public/board/presence": {
    // A visit reads its board by the link's token and locks nothing: a held board keeps it waiting on nothing.
    name: "a visit beside a held board waits on nothing",
    run: async () => {
      const { boardId } = await signedInOnBoard();
      const token = "t".repeat(32);
      await db.update(boards).set({ publicToken: token }).where(eq(boards.id, boardId));
      const answered = await whileLocked(
        (tx) => tx`select id from board where id = ${boardId} for update`,
        () => postVisit(app, { token, visitor: "a1b2c3d4e5f6a7b8c9d0" }),
        { waiters: 0 },
      );
      expect(answered.status).toBe(204);
    },
  },
  "POST /api/v1/public/board/moves": {
    // A visitor's move reads its board by the link's token and locks nothing.
    name: "a visitor's move beside a held board waits on nothing",
    run: async () => {
      const { boardId } = await signedInOnBoard();
      const pageId = crypto.randomUUID();
      const token = "m".repeat(32);
      await db.update(boards).set({ publicToken: token }).where(eq(boards.id, boardId));
      const answered = await whileLocked(
        (tx) => tx`select id from board where id = ${boardId} for update`,
        () =>
          postVisitMoves(app, {
            token,
            visitor: "a1b2c3d4e5f6a7b8c9d0",
            pageId,
            cursor: { x: 1, y: 2 },
          }),
        { waiters: 0 },
      );
      expect(answered.status).toBe(204);
    },
  },
} satisfies Record<WriteRouteOf<"live">, Case>;
