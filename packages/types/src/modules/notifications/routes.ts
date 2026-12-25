import { idParamSchema } from "../../inputs";
import { answers, fromVendor, NO_CONTENT, ofPerson, pages, type Routes } from "../../route-entries";
import {
  deviceSchema,
  notificationPreferencesSchema,
  notificationSchema,
  notificationSummarySchema,
} from "./dto";
import {
  deliveredSchema,
  deviceUploadSchema,
  installationParamSchema,
  listNotificationsQuerySchema,
  markReadSchema,
  openedSchema,
  unsubscribeQuerySchema,
  updatePreferencesSchema,
} from "./inputs";

export const NOTIFICATIONS_ROUTES = {
  "GET /api/v1/notifications": ofPerson(pages(notificationSchema), {
    input: { query: listNotificationsQuerySchema },
  }),
  "GET /api/v1/notifications/summary": ofPerson(answers(notificationSummarySchema)),
  "POST /api/v1/notifications/read": ofPerson(NO_CONTENT, { input: { json: markReadSchema } }),
  "POST /api/v1/notifications/{id}/opened": ofPerson(NO_CONTENT, {
    input: { param: idParamSchema, json: openedSchema },
  }),
  "POST /api/v1/notifications/{id}/delivered": ofPerson(NO_CONTENT, {
    input: { param: idParamSchema, json: deliveredSchema },
  }),
  "GET /api/v1/notifications/preferences": ofPerson(answers(notificationPreferencesSchema), {
    contract: { etag: true },
  }),
  "PATCH /api/v1/notifications/preferences": ofPerson(answers(notificationPreferencesSchema), {
    input: { json: updatePreferencesSchema },
    contract: { ifMatch: true },
  }),
  // Raw bodies: a mail client's one-click unsubscribe (RFC 8058) and Resend's events.
  "POST /api/v1/public/notifications/unsubscribe": fromVendor(NO_CONTENT, {
    input: { query: unsubscribeQuerySchema },
  }),
  "POST /api/v1/webhooks/resend": fromVendor(NO_CONTENT),
  "PUT /api/v1/devices/{installationId}": ofPerson(answers(deviceSchema), {
    input: { param: installationParamSchema, json: deviceUploadSchema },
  }),
  "DELETE /api/v1/devices/{installationId}": ofPerson(NO_CONTENT, {
    input: { param: installationParamSchema },
  }),
} as const satisfies Routes;
