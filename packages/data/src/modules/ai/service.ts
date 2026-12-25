import type { AiAcceptanceDTO } from "@app/types/modules/ai/dto";
import { call, type MadeIn } from "../../api-client";

/** For owners and admins. */
export async function getAiAcceptance(options: MadeIn): Promise<AiAcceptanceDTO> {
  const { data } = await call("GET /api/v1/ai/acceptance", {}, options);
  return data;
}
