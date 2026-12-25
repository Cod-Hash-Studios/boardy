import type { BodyOf, CursorPage, QueryOf } from "@app/types";
import type {
  DeviceDTO,
  NotificationDTO,
  NotificationPreferencesDTO,
  NotificationSummaryDTO,
} from "@app/types/modules/notifications/dto";
import type { NotificationChannel } from "@app/types/modules/notifications/enums";
import { type ApiRequestOptions, call, writeOptions } from "../../api-client";

export async function listNotifications(
  input: QueryOf<"GET /api/v1/notifications"> = {},
  options: ApiRequestOptions = {},
): Promise<CursorPage<NotificationDTO>> {
  const { data, page } = await call("GET /api/v1/notifications", { query: input }, options);
  return { items: data, nextCursor: page.nextCursor };
}

export async function getNotificationSummary(
  options: ApiRequestOptions = {},
): Promise<NotificationSummaryDTO> {
  const { data } = await call("GET /api/v1/notifications/summary", {}, options);
  return data;
}

export async function markNotificationsRead(
  which: BodyOf<"POST /api/v1/notifications/read">,
  options: ApiRequestOptions = {},
): Promise<void> {
  await call("POST /api/v1/notifications/read", { body: which }, options);
}

/** Also marks it read. */
export async function markNotificationOpened(
  id: string,
  channel: NotificationChannel,
  options: ApiRequestOptions = {},
  installationId?: string,
): Promise<void> {
  await call(
    "POST /api/v1/notifications/{id}/opened",
    { params: { id }, body: installationId ? { channel, installationId } : { channel } },
    options,
  );
}

// @public: read by the template's native app, which Boardy removed.
export async function markNotificationDelivered(
  id: string,
  installationId: string,
  options: ApiRequestOptions = {},
): Promise<void> {
  await call(
    "POST /api/v1/notifications/{id}/delivered",
    { params: { id }, body: { installationId } },
    options,
  );
}

/** Called at every start while push is on. */
export async function registerDevice(
  installationId: string,
  device: BodyOf<"PUT /api/v1/devices/{installationId}">,
  options: ApiRequestOptions = {},
): Promise<DeviceDTO> {
  const { data } = await call(
    "PUT /api/v1/devices/{installationId}",
    { params: { installationId }, body: device },
    options,
  );
  return data;
}

/** Call before signing out. */
export async function removeDevice(
  installationId: string,
  options: ApiRequestOptions = {},
): Promise<void> {
  await call("DELETE /api/v1/devices/{installationId}", { params: { installationId } }, options);
}

export async function getNotificationPreferences(
  options: ApiRequestOptions = {},
): Promise<NotificationPreferencesDTO> {
  const { data } = await call("GET /api/v1/notifications/preferences", {}, options);
  return data;
}

export async function updateNotificationPreferences(
  change: BodyOf<"PATCH /api/v1/notifications/preferences">,
  { revision }: { revision: number },
  options: ApiRequestOptions = {},
): Promise<NotificationPreferencesDTO> {
  const { data } = await call(
    "PATCH /api/v1/notifications/preferences",
    { body: change },
    writeOptions({ revision }, options),
  );
  return data;
}

/** RFC 8058 one-click unsubscribe, by the email link's token and without a session. */
export async function unsubscribeFromNotificationEmail(
  token: string,
  options: ApiRequestOptions = {},
): Promise<void> {
  await call("POST /api/v1/public/notifications/unsubscribe", { query: { token } }, options);
}
