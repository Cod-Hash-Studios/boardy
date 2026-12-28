import { type NotificationTypeSpec, notificationType } from "../../notification-entries";

export const BROADCASTS_NOTIFICATION_TYPES = {
  /**
   * Its words are the broadcast's own, read through `notificationCopyHook`. The copy below shows
   * only once the broadcast is gone, and as the preferences' label.
   */
  broadcast_sent: notificationType({
    category: "announcements",
    channels: { in_app: "on", push: "on", email: "off" },
    params: { broadcastId: "id" },
    link: () => "/notifications",
    copy: {
      en: {
        label: "Announcements",
        description: "News from the product's team.",
        title: () => "An announcement",
        body: () => "An announcement was sent to you.",
      },
    },
  }),
} as const satisfies Record<string, NotificationTypeSpec>;
