import type { NotificationCategory, NotificationChannel } from "./modules/notifications/enums";
import type { Locale } from "./platform";

// Kept apart from the registry so a module's types never load the registry that loads them.

/**
 * A `text` may name what its recipient can see, such as a title. It is kept in the notification row
 * only, never in a job payload.
 */
export type NotificationParamSpec = readonly [string, ...string[]] | "number" | "id" | "text";

type ParamValue<S> = S extends readonly string[]
  ? S[number]
  : S extends "number"
    ? number
    : S extends "id" | "text"
      ? string
      : never;

export type ParamsOf<Specs> = { -readonly [K in keyof Specs]: ParamValue<Specs[K]> };

export interface NotificationCopy<P> {
  /** Shown in the preferences. */
  label: string;
  description: string;
  // Methods, not properties: a method's parameter is compared bivariantly, so a typed
  // registry still reads as `NotificationTypeSpec`.
  title(params: P): string;
  body(params: P): string;
}

/** Whether the channel is on for a person who chose nothing. */
export type ChannelDefault = "on" | "off";

export interface NotificationTypeSpec<
  Specs extends Readonly<Record<string, NotificationParamSpec>> = Readonly<
    Record<string, NotificationParamSpec>
  >,
> {
  readonly category: NotificationCategory;
  /** An absent channel is never used. */
  readonly channels: Readonly<Partial<Record<NotificationChannel, ChannelDefault>>>;
  /** Such as a security notice's email. */
  readonly mandatory?: readonly NotificationChannel[];
  /** Sent through the person's quiet hours. */
  readonly urgent?: boolean;
  /** The push shows a generic line, so its words pass neither Google nor Apple. */
  readonly privatePush?: boolean;
  readonly params: Specs;
  /** A product path without a locale. */
  link(params: ParamsOf<Specs>): string;
  readonly copy: Readonly<Record<Locale, NotificationCopy<ParamsOf<Specs>>>>;
}

/** Infers the parameters for the link and the copy. */
export function notificationType<
  const Specs extends Readonly<Record<string, NotificationParamSpec>>,
>(spec: NotificationTypeSpec<Specs>): NotificationTypeSpec<Specs> {
  return spec;
}
