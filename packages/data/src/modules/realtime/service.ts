import { realtimeEventSchema } from "@app/types";
import { callStream, type MadeIn } from "../../api-client";

export function streamRealtime(options: MadeIn) {
  return callStream("POST /api/v1/realtime", realtimeEventSchema, {}, options);
}
