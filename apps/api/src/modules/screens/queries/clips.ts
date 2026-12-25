import { and, asc, count, eq, isNotNull, ne, not, sql } from "drizzle-orm";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  liveOrganization,
  scoped,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import { screens } from "../schema";
import { imageIsStale, type ScreenRow, shown } from "./shared";

declare module "../../../db/tenant" {
  interface GrantReasons {
    "screens-clips-owed": "the cleanup asks for a screen's clip, in the organization its own row names";
  }
  interface CrossTenantReasons {
    "screens-clips-owed": {
      kind: "job";
      why: "the cleanup finds, in every organization, the drawings whose clip was never looked for";
    };
  }
}

/** Whether what moves in its drawing was never looked for; another drawing coming, its own is asked for then. */
const clipIsOwed = () =>
  and(
    isNotNull(screens.imageDrawnAt),
    sql`${screens.clipAt} is distinct from ${screens.imageDrawnAt}`,
    not(imageIsStale()),
    shown(),
  );

/** How many of the board's screens have a clip, but this one: those in the archives too, which come back with theirs. */
export async function clipsBeside(
  grant: Grant,
  row: Pick<ScreenRow, "id" | "boardId">,
  tx: Executor = executor(),
): Promise<number> {
  const [found] = await tx
    .select({ clips: count() })
    .from(screens)
    .where(
      scoped(
        screens,
        grant,
        eq(screens.boardId, row.boardId),
        ne(screens.id, row.id),
        isNotNull(screens.clipKey),
      ),
    );
  return found?.clips ?? 0;
}

/** How many clips the organization waits for, but this screen's. */
export async function clipsWaiting(
  grant: Grant,
  screenId: string,
  tx: Executor = executor(),
): Promise<number> {
  const [found] = await tx
    .select({ clips: count() })
    .from(screens)
    .where(scoped(screens, grant, ne(screens.id, screenId), clipIsOwed()));
  return found?.clips ?? 0;
}

/**
 * What was found moving in a screen's drawing, `null` for nothing: recorded only while the screen
 * still shows that drawing, known by its image's file, as an encoding is, and holds what it shows:
 * the clip is of the file, which a write changes before the next drawing.
 */
export async function recordClipOf(
  grant: Grant,
  row: Pick<ScreenRow, "id" | "imageKey" | "contentRevision" | "w" | "frameH">,
  clip: { key: ObjectKey; bytes: number } | null,
  tx: Executor = executor(),
): Promise<boolean> {
  if (!row.imageKey) return false;
  const rows = await tx
    .update(screens)
    .set({
      clipKey: clip?.key ?? null,
      clipBytes: clip?.bytes ?? null,
      clipAt: screens.imageDrawnAt,
    })
    .where(
      scoped(
        screens,
        grant,
        eq(screens.id, row.id),
        eq(screens.imageKey, row.imageKey),
        eq(screens.contentRevision, row.contentRevision),
        eq(screens.w, row.w),
        eq(screens.frameH, row.frameH),
      ),
    )
    .returning({ id: screens.id });
  return rows.length > 0;
}

/** The screens shown whose drawing's clip was never looked for, a page of them. */
export async function clipsOwed(
  after: string | null,
  limit: number,
): Promise<{ id: string; organizationId: string }[]> {
  return executor()
    .select({ id: screens.id, organizationId: screens.organizationId })
    .from(screens)
    .where(
      crossTenant(
        "screens-clips-owed",
        clipIsOwed(),
        liveOrganization(screens.organizationId),
        after ? sql`${screens.id} > ${after}` : undefined,
      ),
    )
    .orderBy(asc(screens.id))
    .limit(limit);
}

export function grantOfClip(organizationId: string): Grant {
  return grantAccess(organizationId, "screens-clips-owed");
}
