import type { OnDemandJobName, ScheduledJobName } from "@app/types";
import { kindOf, rowId } from "@app/types";
import { HOUR, MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { z } from "zod";
import { anyDue, enqueue, organizationJob } from "../../db/jobs";
import { type Grant, type Tx, withTransaction } from "../../db/tenant";
import type { FailurePolicy, JobRun, QueuedJob, ScheduledJob } from "../../integrations/pg-boss";
import { giveUpClip, recordScreenClip } from "./clips";
import { clipOwed, drawingOf } from "./mappers";
import { clipsWaiting, findScreen } from "./queries";
import {
  drawScreenImage,
  encodeBoardImages,
  giveUpDrawing,
  screenStillStale,
  sharpenBoardImages,
} from "./work";
import { exportBoard, failExport, sweepExpiredExports } from "./work-exports";
import { drawBoardPreview, drawPageSheets, drawSectionImage } from "./work-layouts";

/** A drawing is retried twice, a few seconds apart, where its browser crashed or a file did not come. */
const DRAWING: FailurePolicy = {
  retries: 2,
  retryDelaySeconds: secondsOf(5 * SECOND),
  backoff: true,
  timeoutSeconds: secondsOf(2 * MINUTE),
};

/** What people wait for, which a recording takes the processor from. */
const DRAWINGS = [
  "screens.draw-image",
  "screens.draw-slow-image",
  "screens.draw-preview",
  "screens.draw-section",
  "screens.export",
] as const satisfies readonly OnDemandJobName[];

/** How long a recording lets the writes after the one that asked for it pass. */
const CLIP_AFTER_SECONDS = 10;
/**
 * How long it lets drawings pass before it looks again. A minute: the hundred clips a big import
 * leaves, each asking again every ten seconds, ran seventy thousand jobs an hour (28/12/2026).
 */
const CLIP_BUSY_SECONDS = 60;

/**
 * One at a time, while nothing is drawn: each plays its screen for some seconds, which slows a drawing
 * beside it, and beside a long page's capture sees no frame of its own. It is for one drawing alone:
 * the next one's is another job's.
 */
export const recordScreenClipJob = organizationJob({
  name: "screens.record-clip",
  payload: z.object({ organizationId: rowId(), screenId: rowId(), drawingId: rowId() }),
  failure: DRAWING,
  concurrency: 1,
  run: async (grant, { screenId, drawingId }) => {
    if (await anyDue(DRAWINGS))
      await withTransaction((tx) => askClip(grant, screenId, tx, CLIP_BUSY_SECONDS));
    else await recordScreenClip(grant, screenId, drawingId);
  },
  onGiveUp: (grant, { screenId, drawingId }) => giveUpClip(grant, screenId, drawingId),
});

/** Asks for the clip of the drawing the screen shows, behind as many as its organization waits for. */
export async function askClip(
  grant: Grant,
  screenId: string,
  tx: Tx,
  afterSeconds = CLIP_AFTER_SECONDS,
): Promise<void> {
  const row = await findScreen(grant, screenId, tx);
  const drawingId = row && drawingOf(row);
  if (!drawingId || !clipOwed(row)) return;
  await enqueue(recordScreenClipJob, grant, [{ screenId, drawingId }], tx, {
    priority: -(await clipsWaiting(grant, screenId, tx)),
    afterSeconds,
  });
}

/** How long a board's preview waits for the writes after the one that asked it. */
const PREVIEW_WINDOW_MS = 15_000;

/**
 * Asked by `askPreviews`, one job a board and a window. With it, each page's far view, drawn again
 * from the same changes (`drawPageSheets`).
 */
export const drawBoardPreviewJob = organizationJob({
  name: "screens.draw-preview",
  payload: z.object({ organizationId: rowId(), boardId: rowId() }),
  key: ({ boardId }) => `${boardId}:${Math.floor(Date.now() / PREVIEW_WINDOW_MS)}`,
  failure: DRAWING,
  run: async (grant, { boardId }) => {
    const began = Date.now();
    await drawBoardPreview(grant, boardId);
    // A far view of some hundreds of tiles takes more than a run, and so do a thousand screens'
    // images an earlier release left as PNGs, encoded again once the far view stands, then the
    // sharp ones it never made: the next window's run goes on.
    if (
      (await drawPageSheets(grant, boardId)) ||
      (await encodeBoardImages(grant, boardId)) ||
      (await sharpenBoardImages(grant, boardId, began))
    )
      await withTransaction((tx) => askPreviews(grant, [boardId], tx));
  },
});

/**
 * Asks for the pictures drawn of whole boards, as this window ends: one drawn sooner would lack what
 * is written after it, whose own asking the window's one job already answers.
 */
export function askPreviews(grant: Grant, boardIds: readonly string[], tx: Tx): Promise<void> {
  const left = PREVIEW_WINDOW_MS - (Date.now() % PREVIEW_WINDOW_MS);
  return enqueue(
    drawBoardPreviewJob,
    grant,
    boardIds.map((boardId) => ({ boardId })),
    tx,
    { afterSeconds: Math.ceil(left / SECOND) },
  );
}

const drawnScreen = z.object({
  organizationId: rowId(),
  screenId: rowId(),
  again: kindOf(["after-failure"]).optional(),
});

type DrawnScreen = z.infer<typeof drawnScreen>;

async function draw(
  grant: Grant,
  { screenId, again }: DrawnScreen,
  { jobId, priority }: JobRun,
  quick: boolean,
): Promise<void> {
  const { boardId, unfinished, slow } = await drawScreenImage(grant, screenId, jobId, quick);
  await withTransaction(async (tx) => {
    if (unfinished) await enqueue(drawScreenImageJob, grant, [{ screenId }], tx);
    // Still the drawing a give-up left, if it was: its own give-up leaves none after it. And still
    // behind a lone write elsewhere, where a burst put it.
    if (slow) await enqueue(drawSlowScreenImageJob, grant, [{ screenId, again }], tx, { priority });
    if (!boardId) return;
    await askPreviews(grant, [boardId], tx);
    await askClip(grant, screenId, tx);
  });
}

/**
 * The jobs that met its hold left the screen to it: one fresh drawing draws what they wrote. That
 * one's own give-up leaves none, so a screen no browser can draw is not drawn on forever: why is
 * kept instead (`giveUpDrawing`). A page that answers nothing never comes here: it is given up on at
 * its one slow drawing (`drawOnce`).
 */
async function giveUp(grant: Grant, { screenId, again }: DrawnScreen): Promise<void> {
  if (again ? await giveUpDrawing(grant, screenId) : !(await screenStillStale(grant, screenId)))
    return;
  await withTransaction((tx) =>
    enqueue(drawScreenImageJob, grant, [{ screenId, again: "after-failure" }], tx),
  );
}

/**
 * On each write and resize; a run that finds its screen drawn does nothing, and one that finds it held
 * by another drawing leaves it to that one, which draws again what it missed (BRD-07). Not keyed by
 * its screen: a keyed job is not enqueued again while pg-boss keeps the last, which would leave a
 * later write undrawn. `again` marks the fresh drawing a give-up leaves.
 */
export const drawScreenImageJob = organizationJob({
  name: "screens.draw-image",
  payload: drawnScreen,
  failure: DRAWING,
  // Each run draws in a browser of its own. Three at once, not six: on the shared server, six
  // drawings of an import of a thousand screens took the processor from every request for twenty
  // minutes; a board's burst is drawn more slowly and the product stays quick meanwhile.
  concurrency: 3,
  run: (grant, payload, attempt) => draw(grant, payload, attempt, true),
  onGiveUp: giveUp,
});

/**
 * Draws first what someone waits for: an agent looks at one screen of the hundreds its part has just
 * left to draw, and would wait behind them all. The n-th still waits behind n, as a burst does, so a
 * lone write elsewhere is drawn after the first. The drawings already asked find theirs done.
 */
export async function drawFirst(grant: Grant, screenIds: readonly string[]): Promise<void> {
  if (screenIds.length === 0) return;
  await withTransaction((tx) =>
    enqueue(
      drawScreenImageJob,
      grant,
      screenIds.map((screenId) => ({ screenId })),
      tx,
      { priorities: screenIds.map((_, index) => 1 - index) },
    ),
  );
}

/**
 * The screens the job above found long to draw, one at a time: an animated site, a very tall page, one
 * that answers nothing. The others' burst waits for them at most as much as their memory leaves it
 * less room.
 */
export const drawSlowScreenImageJob = organizationJob({
  name: "screens.draw-slow-image",
  payload: drawnScreen,
  failure: DRAWING,
  concurrency: 1,
  run: (grant, payload, attempt) => draw(grant, payload, attempt, false),
  onGiveUp: giveUp,
});

/**
 * How long one asking of a section's image stands for those after it: short, so a screen drawn
 * again just after is shown at the next ask. A run that finds its image made does nothing.
 */
const SECTION_WINDOW_MS = 2 * SECOND;

/** Asked by the section's image route, drawn again once its screens changed. */
export const drawSectionImageJob = organizationJob({
  name: "screens.draw-section",
  payload: z.object({ organizationId: rowId(), nodeId: rowId() }),
  key: ({ nodeId }) => `${nodeId}:${Math.floor(Date.now() / SECTION_WINDOW_MS)}`,
  failure: DRAWING,
  run: (grant, { nodeId }) => drawSectionImage(grant, nodeId),
});

/** An export: retried twice, then answered failed, never left pending. */
export const exportBoardJob = organizationJob({
  name: "screens.export",
  payload: z.object({ organizationId: rowId(), exportId: rowId() }),
  key: ({ exportId }) => exportId,
  failure: {
    retries: 2,
    retryDelaySeconds: secondsOf(10 * SECOND),
    backoff: true,
    timeoutSeconds: secondsOf(10 * MINUTE),
  },
  run: (grant, { exportId }) => exportBoard(grant, exportId),
  onGiveUp: (grant, { exportId }) => failExport(grant, exportId),
});

export const SCREENS_QUEUED_JOBS: readonly QueuedJob<OnDemandJobName>[] = [
  drawScreenImageJob,
  drawSlowScreenImageJob,
  drawBoardPreviewJob,
  drawSectionImageJob,
  recordScreenClipJob,
  exportBoardJob,
];

export const SCREENS_SCHEDULED_JOBS: readonly ScheduledJob<ScheduledJobName>[] = [
  {
    name: "screens-exports-sweep",
    // Hourly, so an export leaves within the hour after its 24 hours.
    cron: "23 * * * *",
    run: async () => {
      await sweepExpiredExports();
    },
    failure: {
      retries: 2,
      retryDelaySeconds: secondsOf(5 * MINUTE),
      backoff: true,
      timeoutSeconds: secondsOf(HOUR / 2),
    },
  },
];
