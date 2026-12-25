import type { Locale } from "@app/types";
import { defineHook } from "../../common/hooks";

/**
 * Never rename an `id` a broadcast names. The fan-out joins members to
 * `user`, so a deleted, banned or guest account is never reached.
 */
export interface BroadcastSegment {
  id: string;
  label: Record<Locale, string>;
  members(after: string | null, limit: number): Promise<readonly string[]>;
}

/** Filled in `hooks.ts`. The template defines none. */
export const broadcastSegmentsHook = defineHook<readonly BroadcastSegment[]>("broadcasts.segments");

export function segmentOf(id: string): BroadcastSegment | undefined {
  return broadcastSegmentsHook.get().find((segment) => segment.id === id);
}
