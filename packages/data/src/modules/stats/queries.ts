import { type CalendarDay, isCalendarDay } from "@app/types";
import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { firstParam, type UrlParam } from "../../params";
import { statsKeys } from "./keys";
import { readStatsNumbers } from "./service";

/** `null` for no valid window, so the API applies its default, since only it knows its reporting zone. */
export function readAdminStatsParams(params: {
  from?: UrlParam;
  to?: UrlParam;
}): { from: CalendarDay; to: CalendarDay } | null {
  const from = firstParam(params.from);
  const to = firstParam(params.to);
  return from && to && isCalendarDay(from) && isCalendarDay(to) && from <= to ? { from, to } : null;
}

export function adminStatsQuery(
  window: { from: string; to: string } | null,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: statsKeys.numbers(window),
    queryFn: ({ signal }) => readStatsNumbers(window, { ...options, signal }),
    staleTime: TTL.SHARED,
  });
}
