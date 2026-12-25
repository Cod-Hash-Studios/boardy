import type { RealtimeChange } from "@app/types";
import { defineHook } from "../../common/hooks";
import type { Reach } from "../../common/reach";
import type { Grant } from "../../db/tenant";

/**
 * Narrows what a person hears past their role's readers, such as a guest, who hears only of what is
 * shared with them. `undefined` when nothing is left. Filled by the product (`live`).
 */
export type Audience = (
  grant: Grant,
  reach: Reach,
  role: string,
  changes: RealtimeChange[] | null,
) => Promise<RealtimeChange[] | null | undefined>;

export const realtimeAudienceHook = defineHook<Audience>("realtime.audience");

/** Every change the role may read reaches the person: the template's audience. */
export const everyReader: Audience = async (_grant, _reach, _role, changes) => changes;
