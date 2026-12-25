import type { BodyOf, QueryOf } from "@app/types";
import type { StatsNumbersDTO } from "@app/types/modules/stats/dto";
import { type ApiRequestOptions, call } from "../../api-client";

/** Route patterns, never paths, so no identifier leaves the client. */
export async function countStatsView(
  input: BodyOf<"POST /api/v1/stats/views">,
  options: ApiRequestOptions = {},
): Promise<void> {
  await call("POST /api/v1/stats/views", { body: input }, options);
}

/** A funnel step: a registry name with no properties. */
export async function countStatsEvent(
  input: BodyOf<"POST /api/v1/stats/events">,
  options: ApiRequestOptions = {},
): Promise<void> {
  await call("POST /api/v1/stats/events", { body: input }, options);
}

/** Inclusive days of the reporting zone; `null` asks for the API's default, the 30 days ending today. */
export async function readStatsNumbers(
  window: QueryOf<"GET /api/v1/admin/stats"> | null,
  options: ApiRequestOptions = {},
): Promise<StatsNumbersDTO> {
  const { data } = await call("GET /api/v1/admin/stats", window ? { query: window } : {}, options);
  return data;
}
