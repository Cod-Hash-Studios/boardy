import { z } from "zod";
import { NOTIFICATION_TYPE_NAMES } from "../../notifications";
import { openEnum } from "../../open-enum";
import { DEVICE_PLATFORMS, NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS } from "./enums";

/** Rendered in the person's locale by the API. */
export const notificationSchema = z
  .object({
    id: z.uuid(),
    /** Open, since a fork's registry grows and a client only shows the words. */
    type: openEnum(NOTIFICATION_TYPE_NAMES),
    title: z.string(),
    body: z.string(),
    /** A product path without a locale. */
    link: z.string(),
    /** The one it is about, which its link opens in by itself. */
    organizationId: z.uuid().nullable(),
    readAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "NotificationDTO" });
export type NotificationDTO = z.infer<typeof notificationSchema>;

/** Counted up to `LIMITS.unreadCountCap`. */
export const notificationSummarySchema = z
  .object({
    unread: z.int().nonnegative(),
    /** Shown as "99+". */
    capped: z.boolean(),
  })
  .meta({ id: "NotificationSummaryDTO" });
export type NotificationSummaryDTO = z.infer<typeof notificationSummarySchema>;

export const notificationPreferencesSchema = z
  .object({
    types: z.array(
      z.object({
        type: openEnum(NOTIFICATION_TYPE_NAMES),
        category: z.enum(NOTIFICATION_CATEGORIES),
        label: z.string(),
        description: z.string(),
        channels: z.array(
          z.object({
            channel: z.enum(NOTIFICATION_CHANNELS),
            enabled: z.boolean(),
            /** Stays on whatever the person chooses. */
            mandatory: z.boolean(),
          }),
        ),
      }),
    ),
    /** Quiet hours need it, so they are off until a client sends one. */
    timeZone: z.string().nullable(),
    /** Minutes of the day, both or neither. The window may cross midnight. */
    quietFrom: z.int().nullable(),
    quietTo: z.int().nullable(),
    revision: z.int().positive(),
    /** The provider reported the address undeliverable, so no email goes out until `resumeEmail`. */
    emailStopped: z.boolean(),
  })
  .meta({ id: "NotificationPreferencesDTO" });
export type NotificationPreferencesDTO = z.infer<typeof notificationPreferencesSchema>;

/** The FCM address is written but never answered. */
export const deviceSchema = z
  .object({
    installationId: z.uuid(),
    platform: z.enum(DEVICE_PLATFORMS),
    appVersion: z.string().nullable(),
    lastSeenAt: z.iso.datetime(),
  })
  .meta({ id: "DeviceDTO" });
export type DeviceDTO = z.infer<typeof deviceSchema>;
