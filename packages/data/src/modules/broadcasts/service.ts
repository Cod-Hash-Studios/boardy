import type { BodyOf, CursorPage, Locale, QueryOf } from "@app/types";
import type {
  BroadcastAudienceDTO,
  BroadcastDTO,
  BroadcastPreviewDTO,
  BroadcastRowDTO,
  BroadcastSegmentDTO,
  BroadcastTarget,
  BroadcastTestDTO,
} from "@app/types/modules/broadcasts/dto";
import { type ApiRequestOptions, call, writeOptions } from "../../api-client";

/** Platform admin only: every route answers anyone else 404. */

export async function listBroadcasts(
  input: QueryOf<"GET /api/v1/admin/broadcasts"> = {},
  options: ApiRequestOptions = {},
): Promise<CursorPage<BroadcastRowDTO>> {
  const { data, page } = await call("GET /api/v1/admin/broadcasts", { query: input }, options);
  return { items: data, nextCursor: page.nextCursor };
}

export async function getBroadcast(
  id: string,
  options: ApiRequestOptions = {},
): Promise<BroadcastDTO> {
  const { data } = await call("GET /api/v1/admin/broadcasts/{id}", { params: { id } }, options);
  return data;
}

export async function createBroadcast(
  input: BodyOf<"POST /api/v1/admin/broadcasts">,
  { idempotencyKey }: { idempotencyKey: string },
  options: ApiRequestOptions = {},
): Promise<BroadcastDTO> {
  const { data } = await call(
    "POST /api/v1/admin/broadcasts",
    { body: input },
    writeOptions({ idempotencyKey }, options),
  );
  return data;
}

/** Past scheduled, it is refused 409 `BROADCAST_LOCKED`. */
export async function updateBroadcast(
  id: string,
  input: BodyOf<"PATCH /api/v1/admin/broadcasts/{id}">,
  { revision }: { revision: number },
  options: ApiRequestOptions = {},
): Promise<BroadcastDTO> {
  const { data } = await call(
    "PATCH /api/v1/admin/broadcasts/{id}",
    { params: { id }, body: input },
    writeOptions({ revision }, options),
  );
  return data;
}

/** A large audience is refused 409 `BROADCAST_UNCONFIRMED` unless the admin confirmed its count. */
export async function scheduleBroadcast(
  id: string,
  input: BodyOf<"POST /api/v1/admin/broadcasts/{id}/schedule">,
  { revision }: { revision: number },
  options: ApiRequestOptions = {},
): Promise<BroadcastDTO> {
  const { data } = await call(
    "POST /api/v1/admin/broadcasts/{id}/schedule",
    { params: { id }, body: input },
    writeOptions({ revision }, options),
  );
  return data;
}

export async function cancelBroadcast(
  id: string,
  { revision }: { revision: number },
  options: ApiRequestOptions = {},
): Promise<BroadcastDTO> {
  const { data } = await call(
    "POST /api/v1/admin/broadcasts/{id}/cancel",
    { params: { id } },
    writeOptions({ revision }, options),
  );
  return data;
}

/** Sends to the caller alone and answers each planned delivery, with the reason for any skipped. */
export async function testBroadcast(
  id: string,
  { idempotencyKey }: { idempotencyKey: string },
  options: ApiRequestOptions = {},
): Promise<BroadcastTestDTO> {
  const { data } = await call(
    "POST /api/v1/admin/broadcasts/{id}/test",
    { params: { id } },
    writeOptions({ idempotencyKey }, options),
  );
  return data;
}

export async function previewBroadcast(
  id: string,
  locale: Locale,
  options: ApiRequestOptions = {},
): Promise<BroadcastPreviewDTO> {
  const { data } = await call(
    "GET /api/v1/admin/broadcasts/{id}/preview",
    { params: { id }, query: { locale } },
    options,
  );
  return data;
}

/** The route reads lists comma-separated. */
export async function readBroadcastAudience(
  target: BroadcastTarget,
  options: ApiRequestOptions = {},
): Promise<BroadcastAudienceDTO> {
  const { data } = await call(
    "GET /api/v1/admin/broadcast-audience",
    {
      query: {
        kind: target.kind,
        organizationId: target.organizationId ?? undefined,
        userId: target.userId ?? undefined,
        segment: target.segment ?? undefined,
        locales: target.locales.length > 0 ? target.locales.join(",") : undefined,
        platforms: target.platforms.length > 0 ? target.platforms.join(",") : undefined,
      },
    },
    options,
  );
  return data;
}

export async function listBroadcastSegments(
  options: ApiRequestOptions = {},
): Promise<BroadcastSegmentDTO[]> {
  const { data } = await call("GET /api/v1/admin/broadcast-segments", {}, options);
  return data;
}
