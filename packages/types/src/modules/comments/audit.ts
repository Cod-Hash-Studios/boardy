import { z } from "zod";
import type { OrganizationAct } from "../../permissions";

export const COMMENTS_AUDIT_TARGETS = ["thread"] as const;

const onScreen = z.object({ screen: z.string() });

export const COMMENTS_AUDIT_METADATA = {
  "thread.created": onScreen,
  "thread.replied": onScreen,
  "thread.handed": z.object({ screen: z.string(), agent: z.string() }),
  "thread.taken_back": onScreen,
  "thread.handled": onScreen,
  "thread.resolved": onScreen,
  "thread.reopened": onScreen,
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/** A board's threads reach whoever has it open, by their id alone: the read holds the access. */
export const COMMENTS_AUDIT_READERS = {
  thread: null,
} as const satisfies Record<string, OrganizationAct | null>;
