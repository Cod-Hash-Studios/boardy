import { realtimeEventSchema } from "../../realtime";
import { inOrganization, listens, type Routes } from "../../route-entries";

export const REALTIME_ROUTES = {
  "POST /api/v1/realtime": inOrganization(listens(realtimeEventSchema)),
} as const satisfies Routes;
