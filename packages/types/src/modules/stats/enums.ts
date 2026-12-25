/** Only the mobile client sends `APP_VERSION_HEADER`. */
export const STATS_PLATFORMS = ["web", "mobile"] as const;
export type StatsPlatform = (typeof STATS_PLATFORMS)[number];
