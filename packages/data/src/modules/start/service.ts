import type { StartDTO } from "@app/types/modules/start/dto";
import type {
  AgainStartInput,
  BeginStartInput,
  UpdateStartInput,
} from "@app/types/modules/start/inputs";
import { type ApiRequestOptions, call, writeOptions } from "../../api-client";

export async function beginStart(
  input: BeginStartInput,
  { idempotencyKey }: { idempotencyKey: string },
  options: ApiRequestOptions = {},
): Promise<StartDTO> {
  const { data } = await call(
    "POST /api/v1/start",
    { body: input },
    writeOptions({ idempotencyKey }, options),
  );
  return data;
}

/** In the organization this tab shows. */
export async function beginAgain(
  input: AgainStartInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<StartDTO> {
  const { data } = await call(
    "POST /api/v1/start/again",
    { body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

export async function updateStart(
  input: UpdateStartInput,
  options: ApiRequestOptions = {},
): Promise<StartDTO> {
  const { data } = await call("PATCH /api/v1/start", { body: input }, options);
  return data;
}

export async function endStart(options: ApiRequestOptions = {}): Promise<void> {
  await call("DELETE /api/v1/start", {}, options);
}
