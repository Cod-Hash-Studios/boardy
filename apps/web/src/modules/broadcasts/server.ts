import "server-only";
import { broadcastDetailQuery } from "@app/data/modules/broadcasts/queries";
import { isUuid } from "@app/types";
import type { BroadcastDTO } from "@app/types/modules/broadcasts/dto";
import { notFound } from "next/navigation";
import { cache } from "react";
import { prefetchRequired } from "@/lib/api/prefetch";

/** Cached so the page and its `generateMetadata` read it once per request. A malformed id is a 404. */
export const prefetchBroadcast = cache(async (id: string) => {
  if (!isUuid(id)) notFound();
  let broadcast: BroadcastDTO | undefined;
  const state = await prefetchRequired(async (queryClient, options) => {
    broadcast = await queryClient.fetchQuery(broadcastDetailQuery(id, options));
  });
  return { state, broadcast };
});
