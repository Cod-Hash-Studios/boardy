import { answers, forAnyone, forPlatformAdmin, NO_CONTENT, type Routes } from "../../route-entries";
import { statsNumbersSchema } from "./dto";
import { statsEventSchema, statsViewSchema, statsWindowQuerySchema } from "./inputs";

export const STATS_ROUTES = {
  // Answered 204 whether counted or not.
  "POST /api/v1/stats/views": forAnyone(NO_CONTENT, { input: { json: statsViewSchema } }),
  "POST /api/v1/stats/events": forAnyone(NO_CONTENT, { input: { json: statsEventSchema } }),
  "GET /api/v1/admin/stats": forPlatformAdmin(answers(statsNumbersSchema), {
    input: { query: statsWindowQuerySchema },
  }),
} as const satisfies Routes;
