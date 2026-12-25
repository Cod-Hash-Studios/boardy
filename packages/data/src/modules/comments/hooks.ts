"use client";

import type { CreateThreadInput, ThreadState } from "@app/types/modules/comments/inputs";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { useOrganizationId } from "../users/hooks";
import { commentsKeys } from "./keys";
import { threadsQuery } from "./queries";
import { addComment, createThread, handThread, resolveThread, takeBackThread } from "./service";

/** A board's threads, open or resolved; read only while `enabled` (the resolved ones, once asked). */
export function useThreads(boardId: string, state: ThreadState, enabled = true) {
  const organizationId = useOrganizationId();
  return useRead({
    ...threadsQuery(organizationId ?? "", boardId, state),
    enabled: enabled && !!organizationId,
  });
}

export function useCreateThread() {
  return useModuleWrite({
    mutationFn: (
      { screenId, input }: { screenId: string; input: CreateThreadInput },
      { key, organization },
    ) => createThread(screenId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(commentsKeys.all),
  });
}

export function useAddComment() {
  return useModuleWrite({
    mutationFn: ({ threadId, body }: { threadId: string; body: string }, { key, organization }) =>
      addComment(threadId, { body }, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(commentsKeys.all),
  });
}

export function useHandThread() {
  return useModuleWrite({
    mutationFn: (
      { threadId, agentLinkId }: { threadId: string; agentLinkId: string },
      { organization },
    ) => handThread(threadId, agentLinkId, { organization }),
    stale: () => staleAfterWrite(commentsKeys.all),
  });
}

export function useTakeBackThread() {
  return useModuleWrite({
    mutationFn: (threadId: string, { organization }) => takeBackThread(threadId, { organization }),
    stale: () => staleAfterWrite(commentsKeys.all),
  });
}

export function useResolveThread() {
  return useModuleWrite({
    mutationFn: (
      { threadId, resolved }: { threadId: string; resolved: boolean },
      { organization },
    ) => resolveThread(threadId, resolved, { organization }),
    stale: () => staleAfterWrite(commentsKeys.all),
  });
}
