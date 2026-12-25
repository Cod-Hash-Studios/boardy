import { z } from "zod";
import { LIMITS } from "./limits";
import { ACCESS_NOTIFICATION_TYPES } from "./modules/access/notifications";
import { BROADCASTS_NOTIFICATION_TYPES } from "./modules/broadcasts/notifications";
import { COMMENTS_NOTIFICATION_TYPES } from "./modules/comments/notifications";
import type { NotificationChannel } from "./modules/notifications/enums";
import type { NotificationParamSpec, NotificationTypeSpec, ParamsOf } from "./notification-entries";
import { registry } from "./registry";

/** Each type with its channels, parameters and copy. The API renders every word, so no client holds copy. */
export const NOTIFICATION_TYPES = registry("NOTIFICATION_TYPES", {
  access: ACCESS_NOTIFICATION_TYPES,
  broadcasts: BROADCASTS_NOTIFICATION_TYPES,
  comments: COMMENTS_NOTIFICATION_TYPES,
}) satisfies Record<string, NotificationTypeSpec>;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;

export type NotificationParams<T extends NotificationType> =
  (typeof NOTIFICATION_TYPES)[T] extends NotificationTypeSpec<infer Specs>
    ? ParamsOf<Specs>
    : never;

/**
 * Read by a name a row holds, which may be a removed type. Tests pass their own probe registry,
 * so the notification core is tested whatever types a product declares.
 */
export type NotificationRegistry = Readonly<Record<string, NotificationTypeSpec>>;

const REGISTRY: NotificationRegistry = NOTIFICATION_TYPES;

/** `undefined` for a type since removed. */
export function notificationSpec(
  name: string,
  registry: NotificationRegistry = REGISTRY,
): NotificationTypeSpec | undefined {
  return Object.hasOwn(registry, name) ? registry[name] : undefined;
}

export const NOTIFICATION_TYPE_NAMES = Object.keys(NOTIFICATION_TYPES) as NotificationType[];

function paramSchema(spec: NotificationParamSpec): z.ZodType {
  if (spec === "number") return z.number().finite();
  if (spec === "id") return z.uuid();
  if (spec === "text") return z.string().max(LIMITS.notificationTextParam);
  return z.enum(spec);
}

/** Applied again when a stored row is read or sent, so a row from an older shape is caught, not rendered wrong. */
export function notificationParamsSchema(
  spec: NotificationTypeSpec,
): z.ZodType<Record<string, unknown>> {
  return z.strictObject(
    Object.fromEntries(Object.entries(spec.params).map(([key, kind]) => [key, paramSchema(kind)])),
  );
}

/** Whether a person is unable to turn this channel off. */
export function isMandatory(spec: NotificationTypeSpec, channel: NotificationChannel): boolean {
  return spec.mandatory?.includes(channel) ?? false;
}
