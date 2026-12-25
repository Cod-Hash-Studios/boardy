import type { AiVendor } from "@app/types/modules/ai/enums";
import { unauthorized } from "../../common/errors";
import { enqueue } from "../../db/jobs";
import { withTransaction } from "../../db/tenant";
import { aiRunCheckJob } from "./jobs";
import { aiRunDoor } from "./runs";

/**
 * Only the token is trusted: the callback just enqueues the run's check. An unsigned one gets a
 * 401, which a vendor does not retry.
 */
export async function receiveRunCallback(
  vendor: AiVendor,
  body: string,
  headers: Headers,
): Promise<void> {
  const read = await aiRunDoor.receiveRunCallback(vendor, body, headers, (grant, runId) =>
    withTransaction((tx) => enqueue(aiRunCheckJob, grant, [{ runId }], tx)),
  );
  if (read === "unsigned") throw unauthorized("The callback's token does not hold");
}
