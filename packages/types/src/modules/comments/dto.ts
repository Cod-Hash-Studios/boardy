import { z } from "zod";
import { elementNameSchema } from "../screens/dto";

/**
 * One remark of a thread. Its author is a person, or an agent acting for one: `agent` then names
 * the link, and `name` the person it acts for. A person whose account is gone leaves `name` null.
 */
export const commentSchema = z
  .object({
    id: z.uuid(),
    author: z.object({
      id: z.uuid().nullable(),
      name: z.string().nullable(),
      agent: z.string().nullable(),
    }),
    body: z.string(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "CommentDTO" });
export type CommentDTO = z.infer<typeof commentSchema>;

/**
 * A thread pinned on a screen (CMT-02): where, as a share of the screen's width and height, its
 * remarks oldest first, the agent it is handed to and whether that agent is done (CMT-04, CMT-06).
 */
export const threadSchema = z
  .object({
    id: z.uuid(),
    boardId: z.uuid(),
    screen: z.object({ id: z.uuid(), title: z.string(), pageId: z.uuid() }),
    x: z.number(),
    y: z.number(),
    /**
     * The element it is about, by its id in the screen's file (`docs/decisions/0033`), as it was
     * named then. `lost` once the file holds it no more. `null` while none is known: the pin alone.
     */
    element: elementNameSchema.extend({ id: z.string(), lost: z.boolean() }).nullable(),
    comments: commentSchema.array(),
    handedTo: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    /** The caller handed it: they may take it back (CMT-09). */
    handedByMe: z.boolean(),
    handledAt: z.iso.datetime().nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ThreadDTO" });
export type ThreadDTO = z.infer<typeof threadSchema>;
