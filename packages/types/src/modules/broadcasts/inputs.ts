import { z } from "zod";
import { cursorPageSchema } from "../../inputs";
import { broadcastCopySchema } from "../../jsonb";
import { LIMITS } from "../../limits";
import { NOTIFICATION_TYPES } from "../../notifications";
import { isProductPath } from "../../patterns";
import { LOCALES } from "../../platform";
import { DEVICE_PLATFORMS, NOTIFICATION_CHANNELS } from "../notifications/enums";
import { BROADCAST_TARGET_KINDS } from "./enums";

const BROADCAST_CHANNELS = Object.keys(NOTIFICATION_TYPES.broadcast_sent.channels);

const linkSchema = z
  .string()
  .max(LIMITS.broadcastBody)
  .refine((link) => isProductPath(link, LOCALES), "A path of the product's, without its locale");

const channelsSchema = z
  .array(z.enum(NOTIFICATION_CHANNELS))
  .min(1)
  .refine((channels) => channels.every((channel) => BROADCAST_CHANNELS.includes(channel)), {
    message: "A channel the announcements do not use",
  })
  .transform((channels) => [...new Set(channels)]);

export const targetSchema = z
  .strictObject({
    kind: z.enum(BROADCAST_TARGET_KINDS),
    organizationId: z.uuid().nullable().default(null),
    userId: z.uuid().nullable().default(null),
    segment: z.string().min(1).max(LIMITS.notificationTextParam).nullable().default(null),
    // A person with no device on these platforms is not reached.
    platforms: z
      .array(z.enum(DEVICE_PLATFORMS))
      .transform((platforms) => [...new Set(platforms)])
      .default([]),
    locales: z
      .array(z.enum(LOCALES))
      .transform((locales) => [...new Set(locales)])
      .default([]),
  })
  .superRefine((target, context) => {
    const named = {
      organization: target.organizationId,
      person: target.userId,
      segment: target.segment,
    } as const;
    for (const [kind, value] of Object.entries(named)) {
      const field =
        kind === "organization" ? "organizationId" : kind === "person" ? "userId" : kind;
      if (target.kind === kind && value === null)
        context.addIssue({
          code: "custom",
          path: [field],
          message: `A ${kind} target names its ${kind}`,
        });
      if (target.kind !== kind && value !== null)
        context.addIssue({
          code: "custom",
          path: [field],
          message: `Only a ${kind} target names one`,
        });
    }
  });
export type TargetInput = z.infer<typeof targetSchema>;

export const createBroadcastSchema = z.strictObject({
  copy: broadcastCopySchema,
  link: linkSchema.nullable().default(null),
  channels: channelsSchema,
  target: targetSchema,
});
export type CreateBroadcastInput = z.infer<typeof createBroadcastSchema>;

export const updateBroadcastSchema = z
  .strictObject({
    copy: broadcastCopySchema,
    link: linkSchema.nullable(),
    channels: channelsSchema,
    target: targetSchema,
  })
  .partial()
  .refine((input) => Object.keys(input).length > 0, { message: "Nothing to change" });
export type UpdateBroadcastInput = z.infer<typeof updateBroadcastSchema>;

export const scheduleBroadcastSchema = z.strictObject({
  /** Absent means now. */
  at: z.iso.datetime({ offset: true }).optional(),
  /** Required when the audience needs confirmation. */
  confirmedAudience: z.int().nonnegative().optional(),
});
export type ScheduleBroadcastInput = z.infer<typeof scheduleBroadcastSchema>;

/** For example `platforms=ios,web`. */
const listInQuery = (value: unknown) =>
  typeof value === "string" && value.length > 0 ? value.split(",") : undefined;

/** The target as a query spells it, each list comma-separated. */
type AudienceQuery = Omit<z.input<typeof targetSchema>, "platforms" | "locales"> & {
  platforms?: string;
  locales?: string;
};

export const audienceQuerySchema = z.preprocess((query: AudienceQuery) => {
  if (typeof query !== "object" || query === null) return query;
  const { platforms, locales, ...rest } = query;
  return {
    ...rest,
    ...(listInQuery(platforms) ? { platforms: listInQuery(platforms) } : {}),
    ...(listInQuery(locales) ? { locales: listInQuery(locales) } : {}),
  };
}, targetSchema);

export const listBroadcastsQuerySchema = cursorPageSchema;

export const previewQuerySchema = z.object({ locale: z.enum(LOCALES) });
