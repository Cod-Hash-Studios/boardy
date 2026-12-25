import { AppError } from "../../../common/errors";
import { type Caller, callerOfLink } from "../../auth";
import { AGENT_DOOR } from "../../routing";

/**
 * The link behind an upload address, read again as each file arrives: its person's caller and what
 * `reach` answers of it (a board, a project), while it stands and may write screens; `null` once it
 * does not, or no longer reaches it.
 */
export async function sender<T>(
  organizationId: string,
  linkId: string,
  reach: (caller: Caller) => Promise<T>,
): Promise<{ caller: Caller; reached: T } | null> {
  const caller = await callerOfLink(AGENT_DOOR.get(), linkId, organizationId);
  if (!caller?.agent?.capabilities.includes("write_screens")) return null;
  try {
    return { caller, reached: await reach(caller) };
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}
