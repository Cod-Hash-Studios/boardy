import { z } from "zod";
import { idParamSchema } from "../../inputs";
import { answers, forPlatformAdmin, pages, type Routes } from "../../route-entries";
import {
  broadcastAudienceSchema,
  broadcastPreviewSchema,
  broadcastRowSchema,
  broadcastSchema,
  broadcastSegmentSchema,
  broadcastTestSchema,
} from "./dto";
import {
  audienceQuerySchema,
  createBroadcastSchema,
  listBroadcastsQuerySchema,
  previewQuerySchema,
  scheduleBroadcastSchema,
  updateBroadcastSchema,
} from "./inputs";

/** The audience and segment routes sit beside `{id}`, never under it. */
export const BROADCASTS_ROUTES = {
  "GET /api/v1/admin/broadcasts": forPlatformAdmin(pages(broadcastRowSchema), {
    input: { query: listBroadcastsQuerySchema },
  }),
  "POST /api/v1/admin/broadcasts": forPlatformAdmin(answers(broadcastSchema, 201), {
    input: { json: createBroadcastSchema },
    contract: { idempotencyKey: "optional" },
  }),
  "GET /api/v1/admin/broadcasts/{id}": forPlatformAdmin(answers(broadcastSchema), {
    input: { param: idParamSchema },
    contract: { etag: true },
  }),
  "PATCH /api/v1/admin/broadcasts/{id}": forPlatformAdmin(answers(broadcastSchema), {
    input: { param: idParamSchema, json: updateBroadcastSchema },
    contract: { ifMatch: true },
  }),
  "POST /api/v1/admin/broadcasts/{id}/schedule": forPlatformAdmin(answers(broadcastSchema), {
    input: { param: idParamSchema, json: scheduleBroadcastSchema },
    contract: { ifMatch: true },
  }),
  "POST /api/v1/admin/broadcasts/{id}/cancel": forPlatformAdmin(answers(broadcastSchema), {
    input: { param: idParamSchema },
    contract: { ifMatch: true },
  }),
  "POST /api/v1/admin/broadcasts/{id}/test": forPlatformAdmin(answers(broadcastTestSchema, 201), {
    input: { param: idParamSchema },
    contract: { idempotencyKey: "required" },
  }),
  "GET /api/v1/admin/broadcasts/{id}/preview": forPlatformAdmin(answers(broadcastPreviewSchema), {
    input: { param: idParamSchema, query: previewQuerySchema },
  }),
  "GET /api/v1/admin/broadcast-audience": forPlatformAdmin(answers(broadcastAudienceSchema), {
    input: { query: audienceQuerySchema },
  }),
  "GET /api/v1/admin/broadcast-segments": forPlatformAdmin(
    answers(z.array(broadcastSegmentSchema)),
  ),
} as const satisfies Routes;
