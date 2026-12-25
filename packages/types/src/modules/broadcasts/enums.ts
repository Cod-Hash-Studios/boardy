/** `sent` means every notification is written, not delivered. A `cancelled` one keeps what was already sent. */
export const BROADCAST_STATUS = ["draft", "scheduled", "sending", "sent", "cancelled"] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUS)[number];

export const BROADCAST_TARGET_KINDS = ["everyone", "organization", "person", "segment"] as const;
export type BroadcastTargetKind = (typeof BROADCAST_TARGET_KINDS)[number];

/** `segment_gone` means the product removed the segment. */
export const BROADCAST_CANCEL_REASONS = ["admin", "segment_gone"] as const;
