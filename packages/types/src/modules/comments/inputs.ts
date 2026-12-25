import { z } from "zod";
import { COMMENT_LIMITS } from "./limits";

/** Plain text, shown escaped wherever it is read; an agent reads it as data. */
const bodySchema = z.string().trim().min(COMMENT_LIMITS.bodyMin).max(COMMENT_LIMITS.body);

/** `x` and `y`: the pin's place as a share of the screen's width and height (CMT-02). */
export const createThreadSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  body: bodySchema,
});
export type CreateThreadInput = z.infer<typeof createThreadSchema>;

export const createCommentSchema = z.object({ body: bodySchema });
export type CreateCommentInput = z.infer<typeof createCommentSchema>;

/** One of the caller's own links (CMT-04). */
export const handThreadSchema = z.object({ agentLinkId: z.uuid() });

/** What the agent says it did, if anything (CMT-06). */
export const handledThreadSchema = z.object({ comment: bodySchema.optional() });
export type HandledThreadInput = z.infer<typeof handledThreadSchema>;

export const THREAD_STATES = ["open", "resolved"] as const;
export type ThreadState = (typeof THREAD_STATES)[number];

/** `?state=`: the open threads, the default, or the resolved ones (CMT-08). */
export const listThreadsQuerySchema = z.object({ state: z.enum(THREAD_STATES).optional() });
