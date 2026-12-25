import {
  type CursorPage,
  isMandatory,
  LIMITS,
  type Locale,
  NOTIFICATION_TYPES,
  type NotificationParams,
  type NotificationRegistry,
  type NotificationType,
  notificationParamsSchema,
  notificationSpec,
} from "@app/types";
import type {
  DeviceDTO,
  NotificationDTO,
  NotificationPreferencesDTO,
} from "@app/types/modules/notifications/dto";
import type { DevicePlatform, NotificationChannel } from "@app/types/modules/notifications/enums";
import type {
  DeviceUploadInput,
  MarkReadInput,
  UpdatePreferencesInput,
} from "@app/types/modules/notifications/inputs";
import { SECOND } from "@app/utils/time";
import { addressBudgetKey, type ClientAddress } from "../../common/client-ip";
import { BY_TIME, decodeCursor, encodeCursor, type ListName, pageFrom } from "../../common/cursor";
import { AppError, notFound, rateLimited, unauthorized } from "../../common/errors";
import { log } from "../../common/logger";
import { checkRevision, type IfMatch } from "../../common/revision";
import { env } from "../../config/env";
import { enqueue } from "../../db/jobs";
import { positionOf } from "../../db/keyset";
import { type Grant, type Tx, withTransaction } from "../../db/tenant";
import {
  RESEND_CLOCK_SKEW_SECONDS,
  readResendCallback,
  resendWebhookConfigured,
} from "../../integrations/resend/webhook";
import { consumeThrottle, type ThrottleRule } from "../rate-limit";
import type { ChannelSenders } from "./channel";
import {
  CHANNEL_SENDERS,
  DELIVERY_LEASE_SECONDS,
  deliverNotificationJob,
  planDeliveries,
} from "./delivery";
import { toDeviceDTO } from "./mappers";
import {
  accountExists,
  choicesFor,
  deleteDeviceOf,
  deleteDevicesOf,
  deleteDevicesOfSessions,
  deleteOrganizationRowsOf,
  emailSendInFlight,
  findSettings,
  insertNotifications,
  isEmailStopped,
  listChoices,
  lockOwnRow,
  lockSettings,
  markDeliveryOpened,
  markPushDelivered,
  markRead,
  membersAmong,
  moveEmailDelivery,
  recordEmailEvent,
  resumeEmailOf,
  type SettingRow,
  stopEmail,
  updateSettings,
  upsertDevice,
  writeChoice,
} from "./queries";
import { renderedRows } from "./summary";
import { readUnsubscribeToken } from "./unsubscribe";

export interface NotifyInput<T extends NotificationType> {
  /** Up to `LIMITS.notifyRecipients`. More is a broadcast. */
  to: string | readonly string[];
  params: NotificationParams<T>;
  /** Every recipient must be a member of this organization now. */
  grant?: Grant;
  /** A second notification with this key for the same person and type is skipped. */
  dedupeKey?: string;
}

/**
 * Call it in the transaction of the change it follows, so the notification
 * exists only if the change commits. Bad input throws and rolls the change back.
 */
export async function notify<T extends NotificationType>(
  type: T,
  input: NotifyInput<T>,
  tx: Tx,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): Promise<string[]> {
  // Looked up by name so the code still compiles in a fork whose registry is empty.
  const spec = notificationSpec(type, registry);
  if (!spec) throw new Error(`notify() names a type the registry lacks: ${type}`);
  const params = notificationParamsSchema(spec).parse(input.params) as Record<
    string,
    string | number
  >;
  const recipients = [...new Set(typeof input.to === "string" ? [input.to] : input.to)];
  if (recipients.length > LIMITS.notifyRecipients)
    throw new Error(`notify() reaches ${LIMITS.notifyRecipients} people at most: send a broadcast`);
  if (input.grant) {
    const members = await membersAmong(input.grant.organizationId, recipients, tx);
    const outside = recipients.filter((userId) => !members.has(userId));
    if (outside.length > 0)
      throw new Error(`notify() names ${outside.length} person(s) outside its organization`);
  }
  const inApp = spec.channels.in_app;
  const mandatoryInApp = isMandatory(spec, "in_app");
  const choices = await choicesFor(type, "in_app", recipients, tx);
  const ids = await insertNotifications(
    recipients.map((userId) => ({
      userId,
      organizationId: input.grant?.organizationId ?? null,
      type,
      params,
      dedupeKey: input.dedupeKey ?? null,
      inInbox: inApp !== undefined && (mandatoryInApp || (choices.get(userId) ?? inApp === "on")),
    })),
    tx,
  );
  await enqueue(
    deliverNotificationJob,
    ids.map((notificationId) => ({ notificationId })),
    tx,
  );
  return ids;
}

export interface BulkNotifyInput<T extends NotificationType> {
  type: T;
  /** Up to `LIMITS.fanoutBatch` people. */
  to: readonly string[];
  params: NotificationParams<T>;
  /** `null` for a test send, which no count reads. */
  broadcastId: string | null;
  /** Every recipient must be a member of this organization now. */
  grant?: Grant;
  channels: readonly NotificationChannel[];
  /** `false` for a test send, which ignores the admin's choices. */
  honourChoices: boolean;
  /** Empty means every device. */
  platforms?: readonly DevicePlatform[];
  dedupeKey?: string;
  /** A test may pass its own senders. */
  senders?: ChannelSenders;
}

/**
 * Plans deliveries inline instead of enqueuing a job per row, so a batch
 * wakes each channel once after the commit. The unique
 * `(broadcast_id, user_id)` skips anyone an earlier batch run already wrote.
 */
export async function notifyInBulk<T extends NotificationType>(
  input: BulkNotifyInput<T>,
  tx: Tx,
  now: Date = new Date(),
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): Promise<string[]> {
  const spec = notificationSpec(input.type, registry);
  if (!spec) throw new Error(`notifyInBulk() names a type the registry lacks: ${input.type}`);
  const params = notificationParamsSchema(spec).parse(input.params) as Record<
    string,
    string | number
  >;
  const recipients = [...new Set(input.to)];
  if (recipients.length > LIMITS.fanoutBatch)
    throw new Error(`notifyInBulk() writes ${LIMITS.fanoutBatch} people a batch at most`);
  if (recipients.length === 0) return [];
  if (input.grant) {
    const members = await membersAmong(input.grant.organizationId, recipients, tx);
    if (recipients.some((userId) => !members.has(userId)))
      throw new Error("notifyInBulk() names a person outside its organization");
  }
  const takesInApp = input.channels.includes("in_app") && spec.channels.in_app !== undefined;
  const choices = input.honourChoices
    ? await choicesFor(input.type, "in_app", recipients, tx)
    : new Map<string, boolean>();
  const ids = await insertNotifications(
    recipients.map((userId) => ({
      userId,
      organizationId: input.grant?.organizationId ?? null,
      type: input.type,
      params,
      dedupeKey: input.dedupeKey ?? null,
      broadcastId: input.broadcastId,
      ignoresChoices: !input.honourChoices,
      inInbox:
        takesInApp &&
        (!input.honourChoices ||
          isMandatory(spec, "in_app") ||
          (choices.get(userId) ?? spec.channels.in_app === "on")),
    })),
    tx,
  );
  for (const id of ids)
    await planDeliveries(id, now, input.senders ?? CHANNEL_SENDERS, registry, {
      channels: input.channels,
      honourChoices: input.honourChoices,
      ...(input.platforms ? { platforms: input.platforms } : {}),
    });
  return ids;
}

/** Filters `userIds` to current members, the people a caller may notify about the organization. */
export async function stillMembers(
  grant: Grant,
  userIds: readonly string[],
  tx: Tx,
): Promise<string[]> {
  const members = await membersAmong(grant.organizationId, userIds, tx);
  return userIds.filter((userId) => members.has(userId));
}

const LIST: ListName = "GET /api/v1/notifications";

/** A row that cannot be rendered is hidden. */
export async function listInbox(
  userId: string,
  locale: Locale,
  { cursor, limit, unread }: { cursor?: string; limit: number; unread?: true },
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): Promise<CursorPage<NotificationDTO>> {
  const filters = { unread };
  const { shown, lastRead } = await renderedRows(
    {
      userId,
      locale,
      unread: unread === true,
      after: decodeCursor(cursor, LIST, filters, BY_TIME),
      want: limit + 1,
    },
    registry,
  );
  const page = pageFrom(shown, {
    list: LIST,
    limit,
    filters,
    positionOf: (row) => positionOf(row.keys),
    map: (row) => row.dto,
  });
  // Hidden rows were read too, so the next page starts after the last row read.
  if (lastRead) return { items: page.items, nextCursor: encodeCursor(LIST, lastRead, filters) };
  return page;
}

export interface Reader {
  userId: string;
  impersonatedBy: string | null;
}

export async function markInboxRead(reader: Reader, input: MarkReadInput): Promise<void> {
  await markRead(
    reader.userId,
    "ids" in input ? { ids: input.ids } : { before: input.before ? new Date(input.before) : null },
  );
}

export async function markOpened(
  reader: Reader,
  id: string,
  channel: NotificationChannel,
  installationId?: string,
): Promise<void> {
  await withTransaction(async (tx) => {
    const row = await lockOwnRow(reader.userId, id, tx);
    if (!row) throw notFound("Notification not found", "NOTIFICATION_NOT_FOUND");
    await markRead(reader.userId, { ids: [id] }, tx);
    const device = installationId ? { userId: reader.userId, installationId } : null;
    await markDeliveryOpened(id, channel, device, tx);
  });
}

/** A lower bound: a device that never reports still may have shown the push. */
export async function markDelivered(
  reader: Reader,
  id: string,
  installationId: string,
): Promise<void> {
  await withTransaction(async (tx) => {
    const row = await lockOwnRow(reader.userId, id, tx);
    if (!row) throw notFound("Notification not found", "NOTIFICATION_NOT_FOUND");
    await markPushDelivered(id, { userId: reader.userId, installationId }, tx);
  });
}

/**
 * Called at every client start. Refused while impersonating, since the
 * person's pushes would reach the operator's device.
 */
export async function registerDevice(
  reader: Reader & { sessionId: string },
  installationId: string,
  input: DeviceUploadInput,
): Promise<DeviceDTO> {
  const row = await withTransaction((tx) =>
    upsertDevice(
      {
        userId: reader.userId,
        installationId,
        sessionId: reader.sessionId,
        fid: input.fid,
        platform: input.platform,
        appVersion: input.appVersion ?? null,
      },
      tx,
    ),
  );
  return toDeviceDTO(row);
}

export async function removeDevice(reader: Reader, installationId: string): Promise<void> {
  await deleteDeviceOf(reader.userId, installationId);
}

/** Called by `auth`'s hooks on a sign-out or a revocation. */
export async function forgetDevicesOfSessions(sessionIds: readonly string[]): Promise<void> {
  await deleteDevicesOfSessions(sessionIds);
}

/** Called by `auth`'s hooks on a ban or an address change. `keep` spares one session's devices. */
export async function forgetDevicesOf(userId: string, keep: string | null = null): Promise<void> {
  await deleteDevicesOf(userId, keep);
}

function toPreferencesDTO(
  locale: Locale,
  choices: readonly { type: string; channel: NotificationChannel; enabled: boolean }[],
  settings: SettingRow | null,
  emailStopped: boolean,
  registry: NotificationRegistry,
): NotificationPreferencesDTO {
  const chosen = new Map(choices.map((c) => [`${c.type}:${c.channel}`, c.enabled]));
  return {
    types: Object.entries(registry).map(([name, spec]) => {
      const type = name as NotificationPreferencesDTO["types"][number]["type"];
      const copy = spec.copy[locale];
      return {
        type,
        category: spec.category,
        label: copy.label,
        description: copy.description,
        channels: (Object.keys(spec.channels) as NotificationChannel[]).map((channel) => {
          const mandatory = isMandatory(spec, channel);
          return {
            channel,
            mandatory,
            enabled:
              mandatory || (chosen.get(`${type}:${channel}`) ?? spec.channels[channel] === "on"),
          };
        }),
      };
    }),
    timeZone: settings?.timeZone ?? null,
    quietFrom: settings?.quietFrom ?? null,
    quietTo: settings?.quietTo ?? null,
    revision: settings?.revision ?? 1,
    emailStopped,
  };
}

export async function getPreferences(
  userId: string,
  locale: Locale,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): Promise<NotificationPreferencesDTO> {
  const [choices, settings, stopped] = await Promise.all([
    listChoices(userId),
    findSettings(userId),
    isEmailStopped(userId),
  ]);
  return toPreferencesDTO(locale, choices, settings, stopped, registry);
}

/** Refused while impersonating, as a rename is. */
export async function updatePreferences(
  reader: Reader,
  locale: Locale,
  ifMatch: IfMatch,
  input: UpdatePreferencesInput,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): Promise<NotificationPreferencesDTO> {
  const { userId } = reader;
  return withTransaction(async (tx) => {
    const current = await lockSettings(userId, tx);
    checkRevision(ifMatch, current.revision);
    for (const choice of input.channels ?? []) {
      // The request's schema already refused unknown types.
      const spec = notificationSpec(choice.type, registry);
      if (!spec) continue;
      await writeChoice(
        userId,
        { ...choice, isDefault: choice.enabled === (spec.channels[choice.channel] === "on") },
        tx,
      );
    }
    const settings = await updateSettings(
      userId,
      {
        ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
        ...(input.quietFrom !== undefined
          ? { quietFrom: input.quietFrom, quietTo: input.quietTo ?? null }
          : {}),
      },
      tx,
    );
    if (input.resumeEmail) await resumeEmailOf(userId, tx);
    return toPreferencesDTO(
      locale,
      await listChoices(userId, tx),
      settings,
      await isEmailStopped(userId, tx),
      registry,
    );
  });
}

/**
 * Best-effort: Better Auth has already committed the removal, and the
 * inbox's join hides those rows anyway.
 */
export async function forgetOrganizationFor(userId: string, organizationId: string): Promise<void> {
  try {
    await deleteOrganizationRowsOf(userId, organizationId);
  } catch (error) {
    log.warn("a former member's notifications were not deleted", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
}

/** Raises the choices' revision, so a client holding the old one gets 412 and re-reads. */
async function turnEmailOff(
  userId: string,
  types: readonly string[],
  registry: NotificationRegistry,
  tx: Tx,
): Promise<void> {
  await lockSettings(userId, tx);
  for (const type of types) {
    const spec = notificationSpec(type, registry);
    if (!spec?.channels.email || isMandatory(spec, "email")) continue;
    await writeChoice(
      userId,
      { type, channel: "email", enabled: false, isDefault: spec.channels.email === "off" },
      tx,
    );
  }
  await updateSettings(userId, {}, tx);
}

/**
 * A valid token is throttled per person and type, never per address: mail
 * providers post everyone's one-clicks from a few addresses.
 */
const UNSUBSCRIBES_OF_A_TOKEN: ThrottleRule = {
  policy: "unsubscribes",
  limit: 10,
  windowSeconds: 60,
};
const FORGED_UNSUBSCRIBES: ThrottleRule = {
  policy: "forged-unsubscribes",
  limit: 10,
  windowSeconds: 60,
};

/**
 * RFC 8058's one-click unsubscribe, with no session. A token for a deleted
 * account, or a type whose email is now mandatory or gone, changes nothing.
 */
export async function unsubscribe(
  clientAddress: ClientAddress | null,
  token: string,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): Promise<void> {
  const secret = env.NOTIFICATIONS_UNSUBSCRIBE_SECRET;
  const named = secret ? readUnsubscribeToken(token, secret) : null;
  const spent = named
    ? await consumeThrottle(`unsubscribes:${named.userId}:${named.type}`, UNSUBSCRIBES_OF_A_TOKEN)
    : await consumeThrottle(
        `forged-unsubscribes:${addressBudgetKey(clientAddress)}`,
        FORGED_UNSUBSCRIBES,
      );
  if (!spent.allowed) throw rateLimited("Too many unsubscribes", spent.throttled);
  if (!named) throw unauthorized("The unsubscribe token does not hold");
  await withTransaction(async (tx) => {
    if (!(await accountExists(named.userId, tx))) return;
    await turnEmailOff(named.userId, [named.type], registry, tx);
  });
}

/**
 * An event no row matches may name a send whose id is not written yet.
 * Only a young event can, so an old or undated one is acknowledged rather
 * than answered 503 until Svix's retries run out.
 */
function youngEnoughToWaitFor(createdAt: Date | null): boolean {
  if (!createdAt) return false;
  const age = Date.now() - createdAt.getTime();
  return age <= (DELIVERY_LEASE_SECONDS + RESEND_CLOCK_SKEW_SECONDS) * SECOND;
}

/**
 * Handled once per event id. A permanent bounce or a suppression stops the
 * address it names, and a complaint turns off every optional email type.
 * An unmatched event during a send answers 503 so Svix retries it.
 */
export async function receiveResendCallback(
  body: string,
  headers: Headers,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): Promise<void> {
  if (!resendWebhookConfigured()) throw notFound("Not found", "NOT_FOUND");
  const callback = readResendCallback(body, headers);
  if (callback.kind === "unsigned") throw unauthorized("The callback's signature does not hold");
  if (callback.kind === "malformed")
    throw new AppError("The callback's body is no event this API knows", "VALIDATION_ERROR");
  const { event } = callback;
  await withTransaction(async (tx) => {
    if (!(await recordEmailEvent(event.id, event.kind, tx)) || event.kind === "unhandled") return;
    const moved =
      event.kind === "delivered"
        ? await moveEmailDelivery(
            event.emailId,
            ["sent"],
            { status: "delivered", reason: null, delivered: true },
            tx,
          )
        : await moveEmailDelivery(
            event.emailId,
            // A person may already have marked the email opened.
            ["sent", "delivered", "opened"],
            { status: "failed", reason: event.kind },
            tx,
          );
    if (!moved) {
      // Thrown inside the transaction, so the event's record rolls back with it.
      if (youngEnoughToWaitFor(event.createdAt) && (await emailSendInFlight(tx)))
        throw new AppError(
          "An email's send is in flight: send the event again",
          "SERVICE_UNAVAILABLE",
        );
      return;
    }
    if (event.permanent && event.bounced) await stopEmail(moved.userId, event.bounced, tx);
    if (event.kind === "complained")
      await turnEmailOff(moved.userId, Object.keys(registry), registry, tx);
  });
}
