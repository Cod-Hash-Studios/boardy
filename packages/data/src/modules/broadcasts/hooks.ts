"use client";

import type { Locale } from "@app/types";
import { keepPreviousData } from "@tanstack/react-query";
import { usePagedRead, useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { broadcastsKeys } from "./keys";
import {
  broadcastAudienceQuery,
  broadcastDetailQuery,
  broadcastPreviewQuery,
  broadcastSegmentsQuery,
  broadcastsListQuery,
} from "./queries";
import {
  cancelBroadcast,
  createBroadcast,
  scheduleBroadcast,
  testBroadcast,
  updateBroadcast,
} from "./service";

type BroadcastInput = Parameters<typeof createBroadcast>[0];
type ScheduleInput = Parameters<typeof scheduleBroadcast>[1];
type AudienceTarget = Parameters<typeof broadcastAudienceQuery>[0];

export function useBroadcasts() {
  return usePagedRead(broadcastsListQuery());
}

export function useBroadcast(id: string) {
  return useRead({ ...broadcastDetailQuery(id), enabled: id.length > 0 });
}

export function useBroadcastPreview(id: string, locale: Locale) {
  return useRead({ ...broadcastPreviewQuery(id, locale), enabled: id.length > 0 });
}

/** `enabled` waits for a target that names its subject, which the route refuses otherwise. */
export function useBroadcastAudience(target: AudienceTarget, enabled: boolean) {
  return useRead({
    ...broadcastAudienceQuery(target),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useBroadcastSegments() {
  return useRead(broadcastSegmentsQuery());
}

const stale = () => [broadcastsKeys.all];

export function useCreateBroadcast() {
  return useModuleWrite({
    mutationFn: (input: BroadcastInput, { key }) =>
      createBroadcast(input, { idempotencyKey: key() }),
    stale,
  });
}

export function useUpdateBroadcast() {
  return useModuleWrite({
    mutationFn: ({
      id,
      revision,
      ...input
    }: { id: string; revision: number } & Partial<BroadcastInput>) =>
      updateBroadcast(id, input, { revision }),
    stale,
  });
}

export function useScheduleBroadcast() {
  return useModuleWrite({
    mutationFn: ({ id, revision, ...input }: { id: string; revision: number } & ScheduleInput) =>
      scheduleBroadcast(id, input, { revision }),
    stale,
  });
}

export function useCancelBroadcast() {
  return useModuleWrite({
    mutationFn: ({ id, revision }: { id: string; revision: number }) =>
      cancelBroadcast(id, { revision }),
    stale,
  });
}

export function useTestBroadcast() {
  return useModuleWrite({
    mutationFn: ({ id }: { id: string }, { key }) => testBroadcast(id, { idempotencyKey: key() }),
    stale,
  });
}
