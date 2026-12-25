import { z } from "zod";
import { broadcastCopySchema } from "../../jsonb";
import { LOCALES } from "../../platform";
import {
  DEVICE_PLATFORMS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_DELIVERY_STATUS,
} from "../notifications/enums";
import { BROADCAST_CANCEL_REASONS, BROADCAST_STATUS, BROADCAST_TARGET_KINDS } from "./enums";

/** An empty filter matches anyone. */
export const broadcastTargetSchema = z.object({
  kind: z.enum(BROADCAST_TARGET_KINDS),
  /** `null` once the organization is deleted. */
  organizationId: z.uuid().nullable(),
  /** `null` once the account is deleted. */
  userId: z.uuid().nullable(),
  /** An id of `broadcastSegmentsHook`. */
  segment: z.string().nullable(),
  platforms: z.array(z.enum(DEVICE_PLATFORMS)),
  locales: z.array(z.enum(LOCALES)),
});
export type BroadcastTarget = z.infer<typeof broadcastTargetSchema>;

export const broadcastCountSchema = z.object({
  channel: z.enum(NOTIFICATION_CHANNELS),
  /** `null` for in-app and email. */
  platform: z.enum(DEVICE_PLATFORMS).nullable(),
  status: z.enum(NOTIFICATION_DELIVERY_STATUS),
  /** A delivery-log reason or a provider's code. */
  reason: z.string().nullable(),
  count: z.int().nonnegative(),
});
export type BroadcastCountDTO = z.infer<typeof broadcastCountSchema>;

const byWhom = z.object({
  /** `null` once the account is gone. */
  userId: z.uuid().nullable(),
  /** The name, or the address when there is none. */
  label: z.string().nullable(),
  at: z.iso.datetime(),
});

export const broadcastSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(BROADCAST_STATUS),
    copy: broadcastCopySchema,
    /** A path without a locale. `null` opens the inbox. */
    link: z.string().nullable(),
    channels: z.array(z.enum(NOTIFICATION_CHANNELS)),
    target: broadcastTargetSchema,
    /** `null` for a draft. */
    sendAt: z.iso.datetime().nullable(),
    created: byWhom,
    scheduled: byWhom.nullable(),
    cancelled: byWhom.extend({ reason: z.enum(BROADCAST_CANCEL_REASONS) }).nullable(),
    /** When the fan-out wrote its last recipient. */
    sentAt: z.iso.datetime().nullable(),
    recipients: z.int().nonnegative(),
    /** Counted live, or frozen before the notifications are purged. */
    counts: z.array(broadcastCountSchema),
    revision: z.int().positive(),
  })
  .meta({ id: "BroadcastDTO" });
export type BroadcastDTO = z.infer<typeof broadcastSchema>;

export const broadcastRowSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(BROADCAST_STATUS),
    /** In the default locale. */
    title: z.string(),
    target: broadcastTargetSchema,
    sendAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "BroadcastRowDTO" });
export type BroadcastRowDTO = z.infer<typeof broadcastRowSchema>;

export const broadcastAudienceSchema = z
  .object({
    total: z.int().nonnegative(),
    /** The scan stopped at `LIMITS.broadcastAudienceScan`, so the audience is at least `total`. */
    capped: z.boolean(),
    byLocale: z.array(z.object({ locale: z.enum(LOCALES), count: z.int().nonnegative() })),
    byPlatform: z.array(
      z.object({ platform: z.enum(DEVICE_PLATFORMS), count: z.int().nonnegative() }),
    ),
    /** Scheduling or sending then requires `confirmedAudience`. */
    needsConfirmation: z.boolean(),
  })
  .meta({ id: "BroadcastAudienceDTO" });
export type BroadcastAudienceDTO = z.infer<typeof broadcastAudienceSchema>;

/** Labelled in the admin's locale. */
export const broadcastSegmentSchema = z
  .object({ id: z.string(), label: z.string() })
  .meta({ id: "BroadcastSegmentDTO" });
export type BroadcastSegmentDTO = z.infer<typeof broadcastSegmentSchema>;

export const broadcastPreviewSchema = z
  .object({
    locale: z.enum(LOCALES),
    push: z.object({ title: z.string(), body: z.string() }),
    inbox: z.object({ title: z.string(), body: z.string(), link: z.string() }),
    /** As sent, minus the unsubscribe link. */
    email: z.object({ subject: z.string(), html: z.string() }),
  })
  .meta({ id: "BroadcastPreviewDTO" });
export type BroadcastPreviewDTO = z.infer<typeof broadcastPreviewSchema>;

/** A test send to the caller, with its planned deliveries, which the drain sends next. */
export const broadcastTestSchema = z
  .object({
    notificationId: z.uuid(),
    deliveries: z.array(
      z.object({
        channel: z.enum(NOTIFICATION_CHANNELS),
        status: z.enum(NOTIFICATION_DELIVERY_STATUS),
        reason: z.string().nullable(),
        dueAt: z.iso.datetime(),
      }),
    ),
  })
  .meta({ id: "BroadcastTestDTO" });
export type BroadcastTestDTO = z.infer<typeof broadcastTestSchema>;
