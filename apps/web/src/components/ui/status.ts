/**
 * The status roles, in one place so a new role reaches alert, badge and banner.
 * Keep whole class strings: Tailwind scans this file.
 */
export const STATUSES = ["destructive", "success", "warning", "info"] as const;
export type Status = (typeof STATUSES)[number];

/** A translucent surface under the role's text, for a badge or the page's banner. */
export const STATUS_TINT: Record<Status, string> = {
  destructive: "bg-destructive-tint text-destructive-text",
  success: "bg-success-tint text-success-text",
  warning: "bg-warning-tint text-warning-text",
  info: "bg-info-tint text-info-text",
};

/** The role as text on a card, for an alert. */
export const STATUS_ON_CARD: Record<Status, string> = {
  destructive:
    "bg-card text-destructive-text *:data-[slot=alert-description]:text-destructive-text",
  success: "bg-card text-success-text *:data-[slot=alert-description]:text-success-text",
  warning: "bg-card text-warning-text *:data-[slot=alert-description]:text-warning-text",
  info: "bg-card text-info-text *:data-[slot=alert-description]:text-info-text",
};
