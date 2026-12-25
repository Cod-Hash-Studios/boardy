import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { type ApiRequestOptions, call, writeOptions } from "../../api-client";

export async function getMe(options: ApiRequestOptions = {}): Promise<UserProfileDTO> {
  const { data } = await call("GET /api/v1/me", {}, options);
  return data;
}

export async function renameMe(
  name: string,
  { revision }: { revision: number },
  options: ApiRequestOptions = {},
): Promise<UserProfileDTO> {
  const { data } = await call(
    "PATCH /api/v1/me",
    { body: { name } },
    writeOptions({ revision }, options),
  );
  return data;
}
