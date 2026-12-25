import type { PublicConfigDTO } from "@app/types/modules/auth/dto";
import { type ApiRequestOptions, call } from "../../api-client";

/** No session needed. */
export async function getPublicConfig(options: ApiRequestOptions = {}): Promise<PublicConfigDTO> {
  const { data } = await call("GET /api/v1/config", {}, options);
  return data;
}
