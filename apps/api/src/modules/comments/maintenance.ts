import { drain, type MaintenanceTask, rowsRead } from "../../db/batch";
import { enqueue } from "../../db/jobs";
import { withTransaction } from "../../db/tenant";
import { attachThreadJob } from "./jobs";
import { unsoughtThreads } from "./queries";

const BATCH = 100;
/** Each opens its screen in a browser of its own, beside the drawings: a few hundred a day. */
const MAX_BATCHES = 5;

/** Threads pinned before an element was looked for, or by a release that looks for none. */
async function seekElements(): Promise<number> {
  return rowsRead(
    await drain({
      label: "comments.attach",
      batchSize: BATCH,
      maxBatches: MAX_BATCHES,
      page: (after: string | null) => unsoughtThreads(after, BATCH),
      cursorOf: ({ id }) => id,
      each: ({ id, grant }) =>
        withTransaction((tx) => enqueue(attachThreadJob, grant, [{ threadId: id }], tx)),
    }),
  );
}

export function commentsMaintenance(): MaintenanceTask[] {
  return [{ label: "threads whose element was never looked for", run: seekElements }];
}
