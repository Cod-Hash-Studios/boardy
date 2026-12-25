import type { ThreadDTO } from "@app/types/modules/comments/dto";
import type {
  CreateCommentInput,
  CreateThreadInput,
  ThreadState,
} from "@app/types/modules/comments/inputs";
import { type ApiRequestOptions, call, type MadeIn, writeOptions } from "../../api-client";

/** A board's open threads, or its resolved ones, the newest first (CMT-01, CMT-08). */
export async function listThreads(
  boardId: string,
  state: ThreadState,
  options: MadeIn,
): Promise<ThreadDTO[]> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/threads",
    { params: { id: boardId }, query: { state } },
    options,
  );
  return data;
}

/** A thread pinned on a screen, with its first remark (CMT-02). */
export async function createThread(
  screenId: string,
  input: CreateThreadInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<ThreadDTO> {
  const { data } = await call(
    "POST /api/v1/screens/{id}/threads",
    { params: { id: screenId }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** An answer in a thread (CMT-03). */
export async function addComment(
  threadId: string,
  input: CreateCommentInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<ThreadDTO> {
  const { data } = await call(
    "POST /api/v1/threads/{id}/comments",
    { params: { id: threadId }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** Handed to one of the person's own agent links (CMT-04). */
export async function handThread(
  threadId: string,
  agentLinkId: string,
  options: MadeIn,
): Promise<ThreadDTO> {
  const { data } = await call(
    "POST /api/v1/threads/{id}/hand",
    { params: { id: threadId }, body: { agentLinkId } },
    options,
  );
  return data;
}

/** Taken back from the agent holding it (CMT-09). */
export async function takeBackThread(threadId: string, options: MadeIn): Promise<ThreadDTO> {
  const { data } = await call(
    "DELETE /api/v1/threads/{id}/hand",
    { params: { id: threadId } },
    options,
  );
  return data;
}

/** Resolved, or open again (CMT-08). */
export async function resolveThread(
  threadId: string,
  resolved: boolean,
  options: MadeIn,
): Promise<ThreadDTO> {
  const { data } = await call(
    resolved ? "POST /api/v1/threads/{id}/resolve" : "POST /api/v1/threads/{id}/reopen",
    { params: { id: threadId } },
    options,
  );
  return data;
}
