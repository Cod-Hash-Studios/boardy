import {
  DEFAULT_LOCALE,
  LOCALES,
  type Locale,
  NOTIFICATION_TYPES,
  type NotificationParamsJson,
  type NotificationRegistry,
  notificationParamsSchema,
  notificationSpec,
} from "@app/types";
import type { DeviceDTO, NotificationDTO } from "@app/types/modules/notifications/dto";
import type { DeviceRow, NotificationRow } from "./queries";

export interface RenderedNotification {
  title: string;
  body: string;
  link: string;
}

/** Any value outside `LOCALES` reads as the default. */
export function localeOf(value: string | null | undefined): Locale {
  return value && (LOCALES as readonly string[]).includes(value)
    ? (value as Locale)
    : DEFAULT_LOCALE;
}

export type Unrenderable = "unknown_type" | "invalid_params";

/**
 * Re-parses the stored parameters, so a row of a removed type or an old
 * shape is reported, never rendered wrong or answered 500.
 */
export function render(
  row: { type: string; params: NotificationParamsJson },
  locale: Locale,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
  /** A broadcast's own words, from the copy hook. */
  hooked?: RenderedNotification,
): RenderedNotification | Unrenderable {
  const spec = notificationSpec(row.type, registry);
  if (!spec) return "unknown_type";
  const parsed = notificationParamsSchema(spec).safeParse(row.params);
  if (!parsed.success) return "invalid_params";
  if (hooked) return hooked;
  const params = parsed.data as Parameters<typeof spec.link>[0];
  const copy = spec.copy[locale];
  return { title: copy.title(params), body: copy.body(params), link: spec.link(params) };
}

/** `null` hides a row that cannot be rendered. */
export function toNotificationDTO(
  row: NotificationRow,
  locale: Locale,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
  hooked?: RenderedNotification,
): NotificationDTO | null {
  const words = render(row, locale, registry, hooked);
  if (typeof words === "string") return null;
  return {
    id: row.id,
    type: row.type as NotificationDTO["type"],
    ...words,
    organizationId: row.organizationId,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toDeviceDTO(row: DeviceRow): DeviceDTO {
  return {
    installationId: row.installationId,
    platform: row.platform,
    appVersion: row.appVersion,
    lastSeenAt: row.lastSeenAt.toISOString(),
  };
}
