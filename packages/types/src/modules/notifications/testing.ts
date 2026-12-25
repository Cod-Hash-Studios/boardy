import type { NotificationPreferencesDTO } from "./dto";

/** One type, `broadcast_sent`, its push on and its in-app mandatory; no quiet hours. */
export function aNotificationPreferences(
  overrides: Partial<NotificationPreferencesDTO> = {},
): NotificationPreferencesDTO {
  return {
    types: [
      {
        type: "broadcast_sent",
        category: "announcements",
        label: "Announcements",
        description: "What the team announces.",
        channels: [
          { channel: "in_app", enabled: true, mandatory: true },
          { channel: "push", enabled: true, mandatory: false },
        ],
      },
    ],
    timeZone: null,
    quietFrom: null,
    quietTo: null,
    revision: 5,
    emailStopped: false,
    ...overrides,
  };
}
