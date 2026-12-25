import {
  isMandatory,
  LIMITS,
  type Locale,
  NOTIFICATION_TYPES,
  type NotificationRegistry,
  notificationParamsSchema,
  notificationSpec,
  rowId,
  type WakeJobName,
} from "@app/types";
import {
  type DevicePlatform,
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  type NotificationChannel,
} from "@app/types/modules/notifications/enums";
import { MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { z } from "zod";
import { attemptStopping } from "../../common/job-context";
import { log } from "../../common/logger";
import { reportError } from "../../common/observability";
import { env } from "../../config/env";
import { wake } from "../../db/jobs";
import { withTransaction } from "../../db/tenant";
import { type FcmSender, fcmFromEnv } from "../../integrations/fcm";
import { onDemandJob } from "../../integrations/pg-boss";
import { type WakeJob, wakeJob } from "../../integrations/pg-boss/wake";
import { resendConfigured } from "../../integrations/resend/client";
import type {
  ChannelSender,
  ChannelSenders,
  NotificationMessage,
  Outgoing,
  SendDeadlineSeconds,
  SendOutcome,
} from "./channel";
import { copiesFor } from "./copy-hook";
import { emailChannelSender } from "./email-channel";
import { localeOf, type RenderedNotification, render } from "./mappers";
import { createPushSender } from "./push";
import {
  type Claim,
  type ClaimedDelivery,
  claimPlan,
  claimRequest,
  type DeliveryOutcome,
  findSendable,
  findSettings,
  findStoppedEmail,
  insertDeliveries,
  listChoices,
  listDevicesOf,
  membersAmong,
  type NewDelivery,
  REASON_CANCELLED,
  releaseClaim,
  type Settle,
  type SkipReason,
  settleDeliveries,
} from "./queries";
import { quietUntil } from "./quiet-hours";

/*
 * A notification's deliveries are planned once per channel, then sent by
 * that channel's drain, a wake job (`DRAIN_JOBS`). In-app is the row itself.
 * A channel with no sender in `CHANNEL_SENDERS` skips as `unconfigured`.
 */

const LONGEST_SEND_SECONDS: SendDeadlineSeconds = 15;

/**
 * Long enough that a lease never lapses while its sends run, short enough
 * that a dead drain's rows are claimed again within minutes.
 */
export const DELIVERY_LEASE_SECONDS = 20 * LONGEST_SEND_SECONDS;

/**
 * Email needs Resend's key and the unsubscribe secret, since every email
 * carries a one-click unsubscribe. Push needs FCM's service account.
 */
export function defaultSenders(fcm: FcmSender | null, email: boolean): ChannelSenders {
  return {
    ...(email ? { email: emailChannelSender() } : {}),
    ...(fcm ? { push: createPushSender(fcm) } : {}),
  };
}

export const CHANNEL_SENDERS: ChannelSenders = defaultSenders(
  fcmFromEnv(),
  resendConfigured() && Boolean(env.NOTIFICATIONS_UNSUBSCRIBE_SECRET),
);

/** The order the drain claims in: a security notice before an announcement. */
function priorityOf(category: NotificationCategory): number {
  return NOTIFICATION_CATEGORIES.indexOf(category);
}

/** The wait before a refused send is tried again: its `Retry-After`, or a doubling from 30 seconds. */
function retryWaitMs(attempts: number, retryAfterMs?: number): number {
  const doubling = 30 * SECOND * 2 ** Math.max(0, attempts - 1);
  return Math.max(retryAfterMs ?? 0, Math.min(doubling, 30 * MINUTE));
}

/**
 * A broadcast's plan options. A test send ignores the admin's choices, but
 * address stops, missing addresses, quiet hours and unconfigured channels
 * still skip.
 */
export interface PlanOptions {
  channels?: readonly NotificationChannel[];
  honourChoices?: boolean;
  /** Empty or absent means every device. */
  platforms?: readonly DevicePlatform[];
}

/** Idempotent: a second run of the job finds the notification planned and writes nothing. */
export async function planDeliveries(
  notificationId: string,
  now: Date,
  senders: ChannelSenders = CHANNEL_SENDERS,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
  plan: PlanOptions = {},
): Promise<void> {
  await withTransaction(async (tx) => {
    const row = await claimPlan(notificationId, tx);
    if (!row) return;
    const spec = notificationSpec(row.type, registry);
    const skipAll = (reason: SkipReason, channels: readonly NotificationChannel[]) =>
      insertDeliveries(
        channels.map((channel) => ({
          notificationId,
          channel,
          priority: spec ? priorityOf(spec.category) : NOTIFICATION_CATEGORIES.length,
          status: "skipped",
          reason,
        })),
        tx,
      );
    if (!spec) return skipAll("unknown_type", ["in_app"]);
    const channels = (Object.keys(spec.channels) as NotificationChannel[]).filter(
      (channel) => !plan.channels || plan.channels.includes(channel),
    );
    if (!notificationParamsSchema(spec).safeParse(row.params).success)
      return skipAll("invalid_params", channels);
    if (
      row.organizationId &&
      !(await membersAmong(row.organizationId, [row.userId], tx)).has(row.userId)
    )
      return skipAll("left_organization", channels);

    const choices = new Map(
      (await listChoices(row.userId, tx))
        .filter((choice) => choice.type === row.type)
        .map((choice) => [choice.channel, choice.enabled]),
    );
    const settings = await findSettings(row.userId, tx);
    const stopped = (await findStoppedEmail(row.userId, tx)) === row.recipient.email.toLowerCase();
    const quiet =
      settings?.timeZone && settings.quietFrom !== null && settings.quietTo !== null
        ? { timeZone: settings.timeZone, from: settings.quietFrom, to: settings.quietTo }
        : null;
    const due = spec.urgent ? now : (quietUntil(now, quiet) ?? now);
    const priority = priorityOf(spec.category);
    const personDevices = channels.includes("push") ? await listDevicesOf(row.userId, tx) : [];
    const deliveries: NewDelivery[] = channels.flatMap((channel): NewDelivery[] => {
      const base = { notificationId, channel, priority };
      const mandatory = spec.mandatory?.includes(channel) ?? false;
      const enabled =
        mandatory ||
        plan.honourChoices === false ||
        (choices.get(channel) ?? spec.channels[channel] === "on");
      if (channel === "in_app")
        return [
          row.inInbox
            ? { ...base, status: "delivered", reason: null, sentAt: now, deliveredAt: now }
            : { ...base, status: "skipped", reason: "preference" },
        ];
      if (channel === "email" && stopped)
        return [{ ...base, status: "skipped", reason: "address_stopped" }];
      if (!enabled) return [{ ...base, status: "skipped", reason: "preference" }];
      if (channel === "email" && (row.recipient.isAnonymous || !row.recipient.emailVerified))
        return [{ ...base, status: "skipped", reason: "no_address" }];
      if (!senders[channel]) return [{ ...base, status: "skipped", reason: "unconfigured" }];
      // No `dueAt` means due now by the database's clock, which the drain judges by.
      const pending = {
        ...base,
        status: "pending" as const,
        ...(due > now ? { reason: "quiet_hours", dueAt: due } : { reason: null }),
      };
      if (channel !== "push") return [pending];
      // One row a device, each sent and logged on its own.
      const reached = plan.platforms?.length
        ? personDevices.filter((device) => plan.platforms?.includes(device.platform))
        : personDevices;
      if (reached.length === 0) return [{ ...base, status: "skipped", reason: "no_device" }];
      return reached.map((device) => ({
        ...pending,
        deviceId: device.id,
        platform: device.platform,
      }));
    });
    await insertDeliveries(deliveries, tx);
    // `wake()` fires after the commit, now or when quiet hours end.
    for (const channel of new Set(
      deliveries.filter((row) => row.status === "pending").map((row) => row.channel),
    ))
      if (channel !== "in_app") await wake(DRAIN_JOBS[channel], due > now ? due : undefined);
  });
}

/**
 * Stays under the worker's stop grace (`WORKER_STOP.attemptsMs`, 25 s) minus
 * one request. The run checks for a stop only between requests, so the last
 * one must fit in the grace.
 */
export const DRAIN_SLICE_MS = 20 * SECOND;

/** Concurrent runs of one channel's drain, across every replica. */
const DRAIN_SLOTS = 4;

/** The wait after a 429 that carried no `Retry-After`. */
const THROTTLED_WAIT_MS = SECOND;

export type DrainedChannel = Exclude<NotificationChannel, "in_app">;

interface DrainContext {
  channel: DrainedChannel;
  sender: ChannelSender | undefined;
  registry: NotificationRegistry;
  leaseSeconds: number;
  /** On the `performance.now()` clock. */
  sliceEnd: number;
  /** Deployment faults (a refused key), reported once when the run ends. */
  alarms: Set<string>;
}

/** How a request ended, which decides whether the run claims another. */
type Step =
  | "done"
  | "empty"
  /** Budget spent or lease short: the run ends and wakes its job again. */
  | "handed back"
  /** The provider said wait: the rows and the wake move to its `Retry-After`. */
  | "throttled";

interface Ready {
  row: ClaimedDelivery;
  outgoing: Outgoing;
}

/**
 * Re-checks the plan's rules after the budget's wait, since a row can wait
 * for hours. An unsubscribe, a bounce, a removed membership or a cancelled
 * broadcast in the meantime must stop the send.
 */
async function prepare(
  rows: readonly ClaimedDelivery[],
  context: DrainContext,
): Promise<{ ready: Ready[]; settles: Settle[] }> {
  const { channel, registry } = context;
  const sendable = new Map(
    (
      await findSendable(
        rows.map((row) => row.id),
        channel,
      )
    ).map((row) => [row.deliveryId, row]),
  );
  // A broadcast's words are read once per locale, not once per row.
  type Sendable = Awaited<ReturnType<typeof findSendable>>[number];
  const locales = new Map<Locale, Sendable[]>();
  for (const row of sendable.values()) {
    const locale = localeOf(row.locale);
    const ofLocale = locales.get(locale) ?? [];
    ofLocale.push(row);
    locales.set(locale, ofLocale);
  }
  const copies = new Map<string, RenderedNotification>();
  for (const [locale, ofLocale] of locales)
    for (const [id, copy] of await copiesFor(ofLocale, locale)) copies.set(id, copy);

  const ready: Ready[] = [];
  const settles: Settle[] = [];
  const skip = (row: ClaimedDelivery, reason: SkipReason) =>
    settles.push({ id: row.id, attempts: row.attempts, outcome: { status: "skipped", reason } });
  for (const claimed of rows) {
    const row = sendable.get(claimed.id);
    // The person was deleted: the row went with them.
    if (!row) continue;
    if (row.cancelled) {
      skip(claimed, REASON_CANCELLED);
      continue;
    }
    if (!row.stillMember) {
      skip(claimed, "left_organization");
      continue;
    }
    const locale = localeOf(row.locale);
    const words = render(row, locale, registry, copies.get(row.id));
    const spec = notificationSpec(row.type, registry);
    if (typeof words === "string" || !spec) {
      skip(claimed, typeof words === "string" ? words : "unknown_type");
      continue;
    }
    if (channel === "email" && row.addressStopped) {
      skip(claimed, "address_stopped");
      continue;
    }
    const enabled =
      isMandatory(spec, channel) ||
      row.ignoresChoices ||
      (row.choice ?? spec.channels[channel] === "on");
    if (!enabled) {
      skip(claimed, "preference");
      continue;
    }
    const message: NotificationMessage = {
      ...words,
      type: row.type,
      locale,
      optional: !isMandatory(spec, channel),
      notificationId: row.id,
      category: spec.category,
      organizationId: row.organizationId,
      privatePush: spec.privatePush === true,
    };
    ready.push({
      row: claimed,
      outgoing: {
        delivery: { id: claimed.id, attempts: claimed.attempts, deviceId: claimed.deviceId },
        message,
        recipient: { userId: row.userId, email: row.email },
      },
    });
  }
  return { ready, settles };
}

function outcomeOf(row: ClaimedDelivery, outcome: SendOutcome): DeliveryOutcome {
  if (outcome.kind === "sent")
    return { status: "sent", providerRef: outcome.providerRef ?? null, sent: true };
  if (outcome.kind === "failed" || row.attempts >= LIMITS.deliveryAttempts)
    return { status: "failed", reason: outcome.code };
  return {
    status: "pending",
    reason: outcome.code,
    waitMs: retryWaitMs(row.attempts, outcome.retryAfterMs),
  };
}

/** A sender that throws is reported, and its sends are retried as transient refusals. */
async function guarded(
  channel: NotificationChannel,
  userId: string,
  send: () => Promise<SendOutcome[]>,
  count: number,
): Promise<SendOutcome[]> {
  try {
    return await send();
  } catch (error) {
    reportError(`a notification's ${channel} send threw`, error, { userId });
    return Array.from({ length: count }, () => ({ kind: "transient", code: "sender_error" }));
  }
}

/** Waits for the sender's budget until the slice ends or the worker stops. */
async function admitted(sender: ChannelSender, context: DrainContext): Promise<boolean> {
  if (!sender.admit) return true;
  while (!(await sender.admit()))
    if (performance.now() >= context.sliceEnd || attemptStopping()) return false;
  return true;
}

/**
 * A refused settle throws and leaves the rows leased. The claim's own wake
 * (`sendRequest()`) picks them up when the lease lapses, and the resend uses
 * the same keys, so the provider does not send twice.
 */
async function settle(claim: Claim, settles: readonly Settle[], context: DrainContext) {
  const written = await settleDeliveries(claim.lease, settles);
  // The lease fence refused a row: another drain claimed it, or its person was deleted.
  if (written.length < settles.length)
    log.warn("a delivery's outcome was not written: its lease is no longer this request's", {
      channel: context.channel,
    });
  await wakeAt(context.channel, written);
}

/** One wake per distinct due second, not one per row. */
async function wakeAt(
  channel: DrainedChannel,
  rows: readonly { status: string; dueAt: Date }[],
): Promise<void> {
  const seconds = new Map<number, Date>();
  for (const { status, dueAt } of rows)
    if (status === "pending") seconds.set(Math.ceil(dueAt.getTime() / SECOND), dueAt);
  for (const dueAt of seconds.values()) await wake(DRAIN_JOBS[channel], dueAt);
}

/**
 * With `throttled` (a 429), every drain pauses through the shared budget,
 * and the rows and the wake move to the `Retry-After`.
 */
async function handBack(
  claim: Claim,
  rows: readonly ClaimedDelivery[],
  context: DrainContext,
  throttled?: Extract<SendOutcome, { kind: "transient" }>,
): Promise<void> {
  if (!throttled) {
    await releaseClaim(claim.lease, rows);
    return;
  }
  const waitMs = throttled.retryAfterMs ?? THROTTLED_WAIT_MS;
  await context.sender?.pause?.(waitMs);
  await wakeAt(
    context.channel,
    await releaseClaim(claim.lease, rows, { waitMs, reason: throttled.code }),
  );
}

const isThrottled = (
  outcome: SendOutcome,
): outcome is Extract<SendOutcome, { kind: "transient" }> =>
  outcome.kind === "transient" && outcome.throttled === true;

/**
 * An unanswered batch (timeout, network, 5xx) may have been taken, so it is
 * asked once more with the same key and body, which the provider dedupes.
 * A 429 on the retry means the first may have gone, so the rows are counted
 * as attempted and resent alone later: at least once, never lost.
 * A batch is validated all or nothing, so a whole refusal leaves each row
 * pending to be sent alone, and only the faulty one fails.
 */
async function sendBatch(
  claim: Claim,
  ready: readonly Ready[],
  sender: ChannelSender & Required<Pick<ChannelSender, "sendBatch">>,
  covers: () => boolean,
  context: DrainContext,
): Promise<{ settles: Settle[]; step: Step }> {
  const send = () =>
    guarded(
      context.channel,
      ready[0]?.outgoing.recipient.userId ?? "",
      () => sender.sendBatch(ready.map(({ outgoing }) => outgoing)),
      ready.length,
    );
  let outcomes = await send();
  const all = (test: (outcome: SendOutcome) => boolean) =>
    outcomes.length === ready.length && outcomes.every(test);
  const askedAgain =
    all((outcome) => outcome.kind === "transient" && outcome.unanswered === true) &&
    covers() &&
    (!sender.admit || (await sender.admit()));
  if (askedAgain) outcomes = await send();
  const [first] = outcomes;
  const throttled = first && all(isThrottled) && isThrottled(first) ? first : undefined;
  if (throttled && !askedAgain) {
    await handBack(
      claim,
      ready.map(({ row }) => row),
      context,
      throttled,
    );
    return { settles: [], step: "throttled" };
  }
  // Throttled on the retry: every drain waits, and the rows are settled below.
  if (throttled) await sender.pause?.(throttled.retryAfterMs ?? THROTTLED_WAIT_MS);
  const refusedWhole = all((outcome) => outcome.kind === "failed");
  const settles = ready.map(({ row }, index): Settle => {
    const outcome = outcomes[index] ?? { kind: "transient", code: "sender_error" };
    if (outcome.kind === "failed" && outcome.alarm) context.alarms.add(outcome.alarm);
    return {
      id: row.id,
      attempts: row.attempts,
      outcome:
        outcome.kind === "failed"
          ? refusedWhole && row.attempts < LIMITS.deliveryAttempts
            ? { status: "pending", reason: outcome.code, waitMs: 0 }
            : { status: "failed", reason: outcome.code }
          : outcomeOf(row, outcome),
    };
  });
  return { settles, step: throttled ? "throttled" : "done" };
}

/**
 * A send is never started once the lease cannot cover it or the worker
 * stops. Its row is handed back instead. A 429 ends the run.
 */
async function sendEach(
  claim: Claim,
  ready: readonly Ready[],
  sender: ChannelSender,
  covers: () => boolean,
  context: DrainContext,
): Promise<{ settles: Settle[]; step: Step }> {
  const settles: Settle[] = [];
  const unsent: ClaimedDelivery[] = [];
  let throttled: Extract<SendOutcome, { kind: "transient" }> | undefined;
  const throttledRows: ClaimedDelivery[] = [];
  const queue = [...ready];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { row, outgoing } = next;
      if (throttled || !covers() || attemptStopping()) {
        unsent.push(row);
        continue;
      }
      const [outcome = { kind: "transient", code: "sender_error" } as const] = await guarded(
        context.channel,
        outgoing.recipient.userId,
        async () => [await sender.send(outgoing.delivery, outgoing.message, outgoing.recipient)],
        1,
      );
      if (isThrottled(outcome)) {
        throttled ??= outcome;
        throttledRows.push(row);
        continue;
      }
      if (outcome.kind === "failed" && outcome.alarm) context.alarms.add(outcome.alarm);
      settles.push({ id: row.id, attempts: row.attempts, outcome: outcomeOf(row, outcome) });
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.max(1, Math.min(sender.concurrent?.atOnce ?? 1, ready.length)) },
      worker,
    ),
  );
  if (throttled) {
    await handBack(claim, [...throttledRows, ...unsent], context, throttled);
    return { settles, step: "throttled" };
  }
  if (unsent.length > 0) {
    await handBack(claim, unsent, context);
    return { settles, step: "handed back" };
  }
  return { settles, step: "done" };
}

/**
 * The order is claim, budget, re-check, send, settle. Re-checking after the
 * budget's wait honours a cancel or unsubscribe made during it. A send
 * starts only if the lease covers it and its retry, so no rival claims a
 * row mid-send.
 */
async function sendRequest(context: DrainContext): Promise<Step> {
  const { sender, channel, leaseSeconds } = context;
  // Measured before the claim, so the lease is never thought longer than it is.
  const leaseEnd = performance.now() + leaseSeconds * SECOND;
  const claim = await withTransaction(async (tx) => {
    const claimed = await claimRequest(
      channel,
      {
        batch: sender?.sendBatch ? (sender.batchLimit ?? 1) : 1,
        claim: sender?.concurrent?.claim ?? 1,
      },
      leaseSeconds,
      tx,
    );
    // If this run dies holding the claim, this wake retries the rows when the
    // lease lapses, rather than at the next sweep.
    if (claimed) await wake(DRAIN_JOBS[channel], claimed.lapsesBy);
    return claimed;
  });
  if (!claim) return "empty";
  if (!sender) {
    await settle(
      claim,
      claim.rows.map((row) => ({
        id: row.id,
        attempts: row.attempts,
        outcome: { status: "skipped", reason: "unconfigured" },
      })),
      context,
    );
    return "done";
  }
  if (!(await admitted(sender, context))) {
    await handBack(claim, claim.rows, context);
    return "handed back";
  }
  const { ready, settles } = await prepare(claim.rows, context);
  const covers = () => leaseEnd - performance.now() >= 2 * sender.deadlineSeconds * SECOND;
  if (ready.length > 0 && !covers()) {
    await handBack(
      claim,
      ready.map(({ row }) => row),
      context,
    );
    await settle(claim, settles, context);
    return "handed back";
  }
  const sent =
    ready.length === 0
      ? { settles: [], step: "done" as const }
      : claim.batch && sender.sendBatch
        ? await sendBatch(claim, ready, { ...sender, sendBatch: sender.sendBatch }, covers, context)
        : await sendEach(claim, ready, sender, covers, context);
  await settle(claim, [...settles, ...sent.settles], context);
  return sent.step;
}

/**
 * Runs until nothing is due, the slice ends, the worker stops or the
 * provider says wait. Each request is claimed on its own (`claimRequest()`),
 * so concurrent runs never block each other or split a batch. A run that
 * leaves rows due wakes its job again.
 */
export async function drainChannel(
  channel: DrainedChannel,
  options: {
    senders?: ChannelSenders;
    registry?: NotificationRegistry;
    sliceMs?: number;
    leaseSeconds?: number;
  } = {},
): Promise<void> {
  const context: DrainContext = {
    channel,
    sender: (options.senders ?? CHANNEL_SENDERS)[channel],
    registry: options.registry ?? NOTIFICATION_TYPES,
    leaseSeconds: options.leaseSeconds ?? DELIVERY_LEASE_SECONDS,
    sliceEnd: performance.now() + (options.sliceMs ?? DRAIN_SLICE_MS),
    alarms: new Set(),
  };
  let step: Step;
  try {
    do step = await sendRequest(context);
    while (step === "done" && !attemptStopping() && performance.now() < context.sliceEnd);
  } finally {
    for (const alarm of context.alarms)
      reportError("a notification channel's key was refused", new Error(alarm));
  }
  if (step === "done" || step === "handed back") await wake(DRAIN_JOBS[channel]);
}

/** One job per channel, so one channel's backlog never holds another back. */
function drainJob(channel: DrainedChannel): WakeJob<WakeJobName> {
  return wakeJob({
    name: `notifications.drain-${channel}`,
    slots: DRAIN_SLOTS,
    timeoutSeconds: secondsOf(2 * MINUTE),
    run: () => drainChannel(channel),
  });
}

/** Woken by a plan, a retry's due second, or the sweep (`integrations/pg-boss/wake.ts`). */
export const DRAIN_JOBS: Record<DrainedChannel, WakeJob<WakeJobName>> = {
  email: drainJob("email"),
  push: drainJob("push"),
};

/** Enqueued by `notify()` in the caller's transaction. */
export const deliverNotificationJob = onDemandJob({
  name: "notifications.deliver",
  payload: z.object({ notificationId: rowId() }),
  // Sends are the drain's to retry. These retries only cover a database restart.
  failure: {
    retries: 3,
    retryDelaySeconds: 30,
    backoff: true,
    timeoutSeconds: secondsOf(5 * MINUTE),
  },
  run: async ({ notificationId }) => {
    await planDeliveries(notificationId, new Date());
  },
});
