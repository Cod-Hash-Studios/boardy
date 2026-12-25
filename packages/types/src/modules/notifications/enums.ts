export const NOTIFICATION_CHANNELS = ["in_app", "push", "email"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * Each id is also an Android channel's, whose importance is fixed once created. A shipped id is
 * never renamed or removed.
 */
export const NOTIFICATION_CATEGORIES = ["account", "activity", "announcements"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** `sent` means the provider took it. A `skipped` delivery was never sent, and its `reason` says why. */
export const NOTIFICATION_DELIVERY_STATUS = [
  "pending",
  "sent",
  "delivered",
  "opened",
  "failed",
  "skipped",
] as const;
export type NotificationDeliveryStatus = (typeof NOTIFICATION_DELIVERY_STATUS)[number];

/** Shapes the push. */
export const DEVICE_PLATFORMS = ["ios", "android", "web"] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];
