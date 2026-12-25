export const NOTIFICATIONS_JOBS = [
  // Plans a notification's deliveries.
  "notifications.deliver",
] as const;

/** One drain per channel. */
export const NOTIFICATIONS_WAKES = [
  "notifications.drain-email",
  "notifications.drain-push",
] as const;
