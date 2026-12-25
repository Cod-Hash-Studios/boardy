import { eq, inArray, sql } from "drizzle-orm";
import { olderThan } from "../../db/age";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../db/batch";
import { sqlstateOf } from "../../db/sqlstate";
import {
  crossTenant,
  executor,
  type Grant,
  grantAccess,
  scoped,
  scopedValues,
} from "../../db/tenant";
import { liveContext } from "./schema";

declare module "../../db/tenant" {
  interface GrantReasons {
    "live-room-key": "a room key the API signed names the organization its tab was admitted to by its member's caller (live/key.ts)";
  }
  interface CrossTenantReasons {
    "live-context-retention": {
      kind: "retention";
      why: "db:cleanup deletes the contexts no tab refreshed for a while, their instance stopped, in every organization";
    };
  }
}

/** A board's room on every instance: one channel per board, named by its id alone. */
export function boardChannel(boardId: string): string {
  return `live_${boardId.replaceAll("-", "").toLowerCase()}`;
}

/** Outside any transaction: a frame of moves is sent as it is gathered, never after a commit. */
export async function notifyBoard(boardId: string, payload: string): Promise<void> {
  await executor().execute(sql`select pg_notify(${boardChannel(boardId)}, ${payload})`);
}

export interface ContextRow {
  connection: string;
  userId: string;
  boardId: string;
  pageId: string;
  selection: string[];
  view: { x: number; y: number; w: number; h: number };
}

/** A tab's context, written or replaced; a board or page gone meanwhile writes nothing. */
export async function writeContext(organizationId: string, row: ContextRow): Promise<void> {
  const grant = grantAccess(organizationId, "live-room-key");
  await executor()
    .insert(liveContext)
    .values(scopedValues(grant, { ...row, refreshedAt: sql`now()` }))
    .onConflictDoUpdate({
      target: liveContext.connection,
      set: {
        pageId: row.pageId,
        selection: row.selection,
        view: row.view,
        refreshedAt: sql`now()`,
      },
    })
    .catch((error: unknown) => {
      // 23503: the board or the page left; nothing is there to look at.
      if (sqlstateOf(error) === "23503") return;
      throw error;
    });
}

/** Still there: the tab's row, if it has one, refreshed. */
export async function touchContext(grant: Grant, connection: string): Promise<void> {
  await executor()
    .update(liveContext)
    .set({ refreshedAt: sql`now()` })
    .where(scoped(liveContext, grant, eq(liveContext.connection, connection)));
}

export async function deleteContext(grant: Grant, connection: string): Promise<void> {
  await executor()
    .delete(liveContext)
    .where(scoped(liveContext, grant, eq(liveContext.connection, connection)));
}

/** A person's freshest context in the organization, refreshed within `freshSeconds`. */
export async function readContext(
  grant: Grant,
  userId: string,
  freshSeconds: number,
): Promise<ContextRow | null> {
  // A person's open tabs, a handful: the freshest is chosen here, not by an order on a timestamp.
  const rows = await executor()
    .select({
      connection: liveContext.connection,
      userId: liveContext.userId,
      boardId: liveContext.boardId,
      pageId: liveContext.pageId,
      selection: liveContext.selection,
      view: liveContext.view,
      refreshedAt: liveContext.refreshedAt,
    })
    .from(liveContext)
    .where(
      scoped(
        liveContext,
        grant,
        eq(liveContext.userId, userId),
        sql`${liveContext.refreshedAt} >= now() - make_interval(secs => ${freshSeconds})`,
      ),
    );
  let freshest: (typeof rows)[number] | null = null;
  for (const row of rows)
    if (!freshest || row.refreshedAt.getTime() > freshest.refreshedAt.getTime()) freshest = row;
  if (!freshest) return null;
  const { refreshedAt: _, ...context } = freshest;
  return context;
}

/** The contexts no tab refreshed for `seconds`: their instance stopped without saying so. */
export function deleteStaleContexts(seconds: number, options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteStaleContexts",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(liveContext)
        .where(
          crossTenant(
            "live-context-retention",
            inArray(
              liveContext.connection,
              tx
                .select({ connection: liveContext.connection })
                .from(liveContext)
                .where(olderThan(liveContext.refreshedAt, { seconds }))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ connection: liveContext.connection }),
  }).then(rowsRead);
}
