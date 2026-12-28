import type { StartReference } from "@app/types/modules/start/dto";
import type { StartStep } from "@app/types/modules/start/enums";
import { and, eq, isNull } from "drizzle-orm";
import { one, oneOrNull } from "../../db/returning";
import { type Executor, executor, unscoped } from "../../db/tenant";
import { starts } from "./schema";

const START_COLUMNS = {
  organizationId: starts.organizationId,
  boardId: starts.boardId,
  step: starts.step,
  words: starts.words,
  references: starts.references,
};

export interface StartRow {
  organizationId: string;
  boardId: string;
  step: StartStep;
  words: string;
  references: StartReference[];
}

const goingOn = (userId: string) =>
  unscoped(starts, and(eq(starts.userId, userId), isNull(starts.endedAt)));

export async function findStart(
  userId: string,
  tx: Executor = executor(),
): Promise<StartRow | null> {
  return oneOrNull(tx.select(START_COLUMNS).from(starts).where(goingOn(userId)).limit(1));
}

/** A person has one start: another begun takes the place of the last, whose board stays. */
export async function insertStart(
  values: { userId: string; organizationId: string; boardId: string; words: string },
  tx: Executor = executor(),
): Promise<StartRow> {
  const { userId, ...begun } = values;
  return one(
    tx
      .insert(starts)
      .values(values)
      .onConflictDoUpdate({
        target: starts.userId,
        set: { ...begun, step: "references", references: [], endedAt: null, createdAt: new Date() },
      })
      .returning(START_COLUMNS),
    "the start was just written",
  );
}

/** `null` once it ended, even while this waited. */
export async function updateStartRow(
  userId: string,
  values: Partial<Pick<StartRow, "step" | "words" | "references">>,
  tx: Executor = executor(),
): Promise<StartRow | null> {
  return oneOrNull(tx.update(starts).set(values).where(goingOn(userId)).returning(START_COLUMNS));
}

export async function endStartRow(userId: string, tx: Executor = executor()): Promise<void> {
  await tx.update(starts).set({ endedAt: new Date() }).where(goingOn(userId));
}
