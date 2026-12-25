import { z } from "zod";
import { isTimeZone } from "../../days";
import { booleanQuerySchema, cursorPageSchema } from "../../inputs";
import { LIMITS } from "../../limits";
import { isMandatory, notificationSpec } from "../../notifications";
import { DEVICE_PLATFORMS, NOTIFICATION_CHANNELS } from "./enums";

/** `false` becomes absent, so a cursor's filters have one form. */
export const listNotificationsQuerySchema = cursorPageSchema.extend({
  unread: booleanQuerySchema.optional().transform((unread) => unread || undefined),
});

/** `before` defaults to now. */
export const markReadSchema = z.union([
  z.strictObject({ ids: z.array(z.uuid()).min(1).max(LIMITS.notificationReadIds) }),
  z.strictObject({ all: z.literal(true), before: z.iso.datetime().optional() }),
]);
export type MarkReadInput = z.infer<typeof markReadSchema>;

export const openedSchema = z.strictObject({
  channel: z.enum(NOTIFICATION_CHANNELS),
  installationId: z.uuid().optional(),
});

export const deliveredSchema = z.strictObject({ installationId: z.uuid() });

export const installationParamSchema = z.object({ installationId: z.uuid() });

export const deviceUploadSchema = z.strictObject({
  fid: z
    .string()
    .min(1)
    .max(LIMITS.pushAddressChars)
    .regex(/^[\x21-\x7e]+$/, "Visible ASCII characters alone"),
  platform: z.enum(DEVICE_PLATFORMS),
  appVersion: z.string().min(1).max(LIMITS.appVersionChars).nullable().optional(),
});
export type DeviceUploadInput = z.infer<typeof deviceUploadSchema>;

const minuteOfDay = z.int().min(0).max(LIMITS.quietHoursLastMinute);

/** Each refusal names its field, so the web shows it in place. */
export const updatePreferencesSchema = z
  .strictObject({
    channels: z
      .array(
        z.strictObject({
          type: z.string().min(1).max(LIMITS.notificationTextParam),
          channel: z.enum(NOTIFICATION_CHANNELS),
          enabled: z.boolean(),
        }),
      )
      .max(LIMITS.notificationReadIds)
      .optional(),
    timeZone: z.string().min(1).max(LIMITS.timeZoneName).nullable().optional(),
    quietFrom: minuteOfDay.nullable().optional(),
    quietTo: minuteOfDay.nullable().optional(),
    /** Lifts the stop a bounce report wrote. */
    resumeEmail: z.literal(true).optional(),
  })
  .superRefine((input, context) => {
    input.channels?.forEach((choice, index) => {
      const spec = notificationSpec(choice.type);
      if (!spec) {
        context.addIssue({
          code: "custom",
          path: ["channels", index, "type"],
          message: "Unknown type",
        });
        return;
      }
      if (spec.channels[choice.channel] === undefined)
        context.addIssue({
          code: "custom",
          path: ["channels", index, "channel"],
          message: "This type does not use this channel",
        });
      else if (!choice.enabled && isMandatory(spec, choice.channel))
        context.addIssue({
          code: "custom",
          path: ["channels", index, "enabled"],
          message: "This channel cannot be turned off",
        });
    });
    if (input.timeZone && !isTimeZone(input.timeZone))
      context.addIssue({ code: "custom", path: ["timeZone"], message: "Unknown time zone" });
    if ((input.quietFrom === undefined) !== (input.quietTo === undefined))
      context.addIssue({
        code: "custom",
        path: ["quietTo"],
        message: "Send both bounds, or neither",
      });
    else if ((input.quietFrom === null) !== (input.quietTo === null))
      context.addIssue({
        code: "custom",
        path: ["quietTo"],
        message: "Clear both bounds, or neither",
      });
    else if (input.quietFrom != null && input.quietFrom === input.quietTo)
      context.addIssue({ code: "custom", path: ["quietTo"], message: "The bounds must differ" });
  })
  .refine(
    (input) =>
      input.channels !== undefined ||
      input.timeZone !== undefined ||
      input.quietFrom !== undefined ||
      input.resumeEmail !== undefined,
    { message: "Nothing to change" },
  );
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

/** Optional, so a missing token gets the same 401 as a bad one rather than a 400. */
export const unsubscribeQuerySchema = z.object({ token: z.string().optional() });
