import {
  type BroadcastCopy,
  type CursorPage,
  DEFAULT_LOCALE,
  LIMITS,
  LOCALES,
  type Locale,
  type NotificationParamsJson,
  ORGANIZATION_PARAM,
} from "@app/types";
import type {
  BroadcastAudienceDTO,
  BroadcastDTO,
  BroadcastPreviewDTO,
  BroadcastRowDTO,
  BroadcastSegmentDTO,
  BroadcastTestDTO,
} from "@app/types/modules/broadcasts/dto";
import type {
  CreateBroadcastInput,
  ScheduleBroadcastInput,
  TargetInput,
  UpdateBroadcastInput,
} from "@app/types/modules/broadcasts/inputs";
import { DEVICE_PLATFORMS, type DevicePlatform } from "@app/types/modules/notifications/enums";
import { BY_TIME, decodeCursor, type ListName, pageFrom } from "../../common/cursor";
import { AppError, issueAt, notFound } from "../../common/errors";
import { checkRevision, type IfMatch } from "../../common/revision";
import type { Age } from "../../db/age";
import { enqueue } from "../../db/jobs";
import { positionOf } from "../../db/keyset";
import { afterCommit, type Tx, withTransaction } from "../../db/tenant";
import { type PlatformEvent, recordPlatformEvent } from "../auth";
import {
  broadcastsWithRowsOlderThan,
  type ChannelSenders,
  deliveriesOf,
  deliverNotificationJob,
  notifyInBulk,
  platformsOf,
  previewEmail,
  type RenderedNotification,
  skipWaitingDeliveries,
  stillMembers,
  tallyBroadcast,
} from "../notifications";
import { countsOf, namedIn, toBroadcastDTO, toBroadcastRowDTO } from "./mappers";
import {
  type Audience,
  audienceByLocale,
  type BroadcastRow,
  dueBroadcastIds,
  findBroadcast,
  insertBroadcast,
  labelsOf,
  listBroadcastRows,
  lockBroadcast,
  lockNamedAccounts,
  nextRecipients,
  personExists,
  reachableAmong,
  segmentByLocale,
  targetGrant,
  unfrozenAmong,
  updateBroadcastRow,
  wordsOf,
} from "./queries";
import { broadcastSegmentsHook, segmentOf } from "./segments";

/*
 * A platform admin's broadcasts. Editable while a draft or scheduled, then
 * fanned out by the schedule one batch per transaction through `notifyInBulk()`.
 */

const LIST: ListName = "GET /api/v1/admin/broadcasts";

const TYPE = "broadcast_sent";

/** Where a broadcast with no link opens. */
const INBOX_PATH = "/notifications";

export interface Admin {
  userId: string;
}

/** After commit, so a rollback records nothing. */
function recordOnCommit(event: PlatformEvent, admin: Admin, broadcastId: string, detail = {}) {
  afterCommit(() =>
    recordPlatformEvent(event, { actorId: admin.userId, targetId: broadcastId, detail }),
  );
}

const refuseLocked = (row: BroadcastRow) =>
  new AppError(`The broadcast is ${row.status}: it can no longer change`, "BROADCAST_LOCKED");

const missing = () => notFound("Broadcast not found", "BROADCAST_NOT_FOUND");

function targetRefused(
  field: string,
  message: string,
  at: readonly string[] = ["target"],
): AppError {
  return new AppError(message, "VALIDATION_ERROR", {
    issues: [issueAt("body", [...at, field], message)],
  });
}

/** 400 on the field that names a missing organization, person or segment. */
async function checkTarget(target: TargetInput, at?: readonly string[]): Promise<void> {
  if (target.kind === "organization" && target.organizationId)
    if (!(await targetGrant(target.organizationId)))
      throw targetRefused("organizationId", "No such organization", at);
  if (target.kind === "person" && target.userId)
    if (!(await personExists(target.userId))) throw targetRefused("userId", "No such person", at);
  if (target.kind === "segment" && target.segment)
    if (!segmentOf(target.segment)) throw targetRefused("segment", "No such segment", at);
}

const targetColumns = (target: TargetInput) => ({
  targetKind: target.kind,
  targetOrganizationId: target.organizationId,
  targetUserId: target.userId,
  targetSegment: target.segment,
  targetPlatforms: target.platforms,
  targetLocales: target.locales,
});

async function liveCounts(row: BroadcastRow) {
  if (row.totals) return row.totals;
  const { recipients, tally } = await tallyBroadcast(row.id);
  return { recipients, counts: countsOf(tally) };
}

async function toDTO(row: BroadcastRow): Promise<BroadcastDTO> {
  const [counts, labels] = await Promise.all([liveCounts(row), labelsOf(namedIn(row))]);
  return toBroadcastDTO(row, counts, labels);
}

export async function listBroadcasts({
  cursor,
  limit,
}: {
  cursor?: string;
  limit: number;
}): Promise<CursorPage<BroadcastRowDTO>> {
  const filters = {};
  const rows = await listBroadcastRows({
    after: decodeCursor(cursor, LIST, filters, BY_TIME),
    take: limit + 1,
  });
  return pageFrom(rows, {
    list: LIST,
    limit,
    filters,
    positionOf: (row) => positionOf(row.keys),
    map: toBroadcastRowDTO,
  });
}

export async function getBroadcast(id: string): Promise<BroadcastDTO> {
  const row = await findBroadcast(id);
  if (!row) throw missing();
  return toDTO(row);
}

export async function createBroadcast(
  admin: Admin,
  input: CreateBroadcastInput,
): Promise<BroadcastDTO> {
  await checkTarget(input.target);
  return withTransaction(async (tx) => {
    const row = await insertBroadcast(
      {
        copy: input.copy as BroadcastCopy,
        link: input.link,
        channels: input.channels,
        ...targetColumns(input.target),
        createdBy: admin.userId,
      },
      tx,
    );
    recordOnCommit("platform.broadcast_created", admin, row.id);
    return toBroadcastDTO(row, { recipients: 0, counts: [] }, await labelsOf(namedIn(row), tx));
  });
}

/** A scheduled broadcast keeps its send time. */
export async function updateBroadcast(
  admin: Admin,
  id: string,
  ifMatch: IfMatch,
  input: UpdateBroadcastInput,
): Promise<BroadcastDTO> {
  if (input.target) await checkTarget(input.target);
  return withTransaction(async (tx) => {
    const current = await lockBroadcast(id, tx);
    if (!current) throw missing();
    // Under the lock, since the move to `sending` also raises the revision.
    if (current.status !== "draft" && current.status !== "scheduled") throw refuseLocked(current);
    checkRevision(ifMatch, current.revision);
    const row = await updateBroadcastRow(
      id,
      {
        ...(input.copy ? { copy: input.copy as BroadcastCopy } : {}),
        ...(input.link !== undefined ? { link: input.link } : {}),
        ...(input.channels ? { channels: input.channels } : {}),
        ...(input.target ? targetColumns(input.target) : {}),
      },
      tx,
    );
    recordOnCommit("platform.broadcast_updated", admin, id);
    return toBroadcastDTO(row, { recipients: 0, counts: [] }, await labelsOf(namedIn(row), tx));
  });
}

/** Without `at`, the schedule's next minute sends it. */
export async function scheduleBroadcast(
  admin: Admin,
  id: string,
  ifMatch: IfMatch,
  input: ScheduleBroadcastInput,
  now: Date = new Date(),
): Promise<BroadcastDTO> {
  const before = await findBroadcast(id);
  if (!before) throw missing();
  const audience = await audienceOf(targetOfRow(before));
  // A count below the current audience was confirmed before the audience grew,
  // so it confirms nothing. A capped total is the scan's limit.
  if (
    audience.needsConfirmation &&
    (input.confirmedAudience === undefined || input.confirmedAudience < audience.total)
  )
    throw new AppError(
      `This broadcast reaches ${audience.total}${audience.capped ? " or more" : ""} people: send the count you confirmed as confirmedAudience`,
      "BROADCAST_UNCONFIRMED",
    );
  const at = input.at ? new Date(input.at) : now;
  return withTransaction(async (tx) => {
    const current = await lockBroadcast(id, tx);
    if (!current) throw missing();
    if (current.status !== "draft" && current.status !== "scheduled") throw refuseLocked(current);
    checkRevision(ifMatch, current.revision);
    const row = await updateBroadcastRow(
      id,
      { status: "scheduled", sendAt: at, scheduledBy: admin.userId, scheduledAt: now },
      tx,
    );
    recordOnCommit("platform.broadcast_scheduled", admin, id, {
      sendAt: at.toISOString(),
      audience: audience.total,
    });
    return toDTO(row);
  });
}

/**
 * Stops the fan-out at its next batch and skips waiting deliveries. A `sent`
 * broadcast can still be cancelled while deliveries wait behind the drain.
 * With nothing left to skip, the refusal rolls the cancel back.
 */
export async function cancelBroadcast(
  admin: Admin,
  id: string,
  ifMatch: IfMatch,
  now: Date = new Date(),
): Promise<BroadcastDTO> {
  return withTransaction(async (tx) => {
    const current = await lockBroadcast(id, tx);
    if (!current) throw missing();
    if (current.status === "cancelled") throw refuseLocked(current);
    checkRevision(ifMatch, current.revision);
    const { row, skipped } = await cancelRow(current, "admin", admin.userId, now, tx);
    if (current.status === "sent" && skipped === 0) throw refuseLocked(current);
    recordOnCommit("platform.broadcast_cancelled", admin, id);
    return toDTO(row);
  });
}

async function cancelRow(
  row: BroadcastRow,
  reason: "admin" | "segment_gone",
  by: string | null,
  now: Date,
  tx: Tx,
): Promise<{ row: BroadcastRow; skipped: number }> {
  const cancelled = await updateBroadcastRow(
    row.id,
    { status: "cancelled", cancelReason: reason, cancelledBy: by, cancelledAt: now },
    tx,
  );
  return { row: cancelled, skipped: await skipWaitingDeliveries(row.id, tx) };
}

/**
 * Sends to the admin alone, ignoring their choices. Address stops, missing
 * addresses, quiet hours and unconfigured channels still skip.
 */
export async function testBroadcast(admin: Admin, id: string): Promise<BroadcastTestDTO> {
  return withTransaction(async (tx) => {
    const row = await findBroadcast(id, tx);
    if (!row) throw missing();
    if (row.status === "cancelled") throw refuseLocked(row);
    const [notificationId] = await notifyInBulk(
      {
        type: TYPE,
        to: [admin.userId],
        params: { broadcastId: id },
        broadcastId: null,
        channels: row.channels,
        honourChoices: false,
      },
      tx,
    );
    if (!notificationId) throw new Error("A test send writes its row");
    await enqueue(deliverNotificationJob, [{ notificationId }], tx);
    recordOnCommit("platform.broadcast_test_sent", admin, id);
    const deliveries = await deliveriesOf(notificationId, tx);
    return {
      notificationId,
      deliveries: deliveries.map((one) => ({ ...one, dueAt: one.dueAt.toISOString() })),
    };
  });
}

type Words = Pick<BroadcastRow, "copy" | "link" | "targetOrganizationId">;

/** Sent to an organization, it names it: it opens there whichever one the person's session holds. */
function linkOf({ link, targetOrganizationId }: Words): string {
  const address = link ?? INBOX_PATH;
  if (!targetOrganizationId) return address;
  const [page = "", fragment] = address.split("#", 2);
  const named = `${page}${page.includes("?") ? "&" : "?"}${ORGANIZATION_PARAM}=${targetOrganizationId}`;
  return fragment ? `${named}#${fragment}` : named;
}

function wordsIn(broadcast: Words, locale: Locale): RenderedNotification {
  const words = broadcast.copy[locale] ?? broadcast.copy[DEFAULT_LOCALE] ?? { title: "", body: "" };
  return { title: words.title, body: words.body, link: linkOf(broadcast) };
}

/** The email preview uses the same template as the send. */
export async function previewBroadcast(id: string, locale: Locale): Promise<BroadcastPreviewDTO> {
  const row = await findBroadcast(id);
  if (!row) throw missing();
  const words = wordsIn(row, locale);
  const email = await previewEmail({ ...words, type: TYPE, locale, optional: true });
  return {
    locale,
    push: { title: words.title, body: words.body },
    inbox: words,
    email,
  };
}

/**
 * The copy hook's answer, one read per page. A row whose broadcast is gone
 * falls back to its type's own copy.
 */
export async function broadcastCopies(
  rows: readonly { id: string; type: string; params: NotificationParamsJson }[],
  locale: Locale,
): Promise<ReadonlyMap<string, RenderedNotification>> {
  const ours = rows.flatMap((row) =>
    row.type === TYPE && typeof row.params.broadcastId === "string"
      ? [{ id: row.id, broadcastId: row.params.broadcastId }]
      : [],
  );
  const words = new Map(
    (await wordsOf([...new Set(ours.map((row) => row.broadcastId))])).map((one) => [one.id, one]),
  );
  const answered = new Map<string, RenderedNotification>();
  for (const row of ours) {
    const broadcast = words.get(row.broadcastId);
    if (broadcast) answered.set(row.id, wordsIn(broadcast, locale));
  }
  return answered;
}

/** A kept target's locales are as stored: one written while a second language existed names it still. */
type KeptTarget = Omit<TargetInput, "locales"> & { locales: readonly string[] };

function targetOfRow(row: BroadcastRow): KeptTarget {
  return {
    kind: row.targetKind,
    organizationId: row.targetOrganizationId,
    userId: row.targetUserId,
    segment: row.targetSegment,
    platforms: row.targetPlatforms,
    locales: row.targetLocales,
  };
}

const audienceKey = (target: KeptTarget): Audience => ({
  kind: target.kind,
  organizationId: target.organizationId,
  userId: target.userId,
  locales: target.locales,
});

/** A segment is walked up to `scan` members, then the count is capped. */
export async function audienceOf(
  target: KeptTarget,
  scan: number = LIMITS.broadcastAudienceScan,
): Promise<BroadcastAudienceDTO> {
  let byLocale: { locale: string; count: number }[];
  let capped = false;
  const platformsCount = new Map<DevicePlatform, number>();
  if (target.kind === "segment" || target.platforms.length > 0) {
    // Walked in batches: a segment's members come from the product's hook,
    // and a platform filter must read each batch's devices.
    const segment = target.segment ? segmentOf(target.segment) : undefined;
    const tallies = new Map<string, number>();
    let after: string | null = null;
    let walked = 0;
    while (target.kind !== "segment" || segment) {
      const batch = Math.min(LIMITS.fanoutBatch, scan - walked);
      if (batch <= 0) {
        capped = true;
        break;
      }
      const page: string[] = segment
        ? ordered(await segment.members(after, batch), after)
        : await nextRecipients(audienceKey(target), after, batch);
      const devices = await platformsOf(page);
      const reached =
        target.platforms.length > 0
          ? page.filter((id) => devices.get(id)?.some((one) => target.platforms.includes(one)))
          : page;
      for (const { locale, count } of await segmentByLocale(reached, target.locales))
        tallies.set(locale, (tallies.get(locale) ?? 0) + count);
      for (const id of await reachableAmong(reached, target.locales))
        for (const platform of devices.get(id) ?? [])
          platformsCount.set(platform, (platformsCount.get(platform) ?? 0) + 1);
      walked += page.length;
      after = page.at(-1) ?? after;
      if (page.length < batch) break;
    }
    byLocale = [...tallies].map(([locale, count]) => ({ locale, count }));
  } else byLocale = await audienceByLocale(audienceKey(target));
  const counted = LOCALES.flatMap((locale) => {
    const count = byLocale
      .filter((one) => one.locale === locale)
      .reduce((sum, one) => sum + one.count, 0);
    return count > 0 ? [{ locale, count }] : [];
  });
  // An unknown locale counts as the default, as the copy falls back to it.
  const others = byLocale
    .filter((one) => !(LOCALES as readonly string[]).includes(one.locale))
    .reduce((sum, one) => sum + one.count, 0);
  if (others > 0) {
    const fallback = counted.find((one) => one.locale === DEFAULT_LOCALE);
    if (fallback) fallback.count += others;
    else counted.push({ locale: DEFAULT_LOCALE, count: others });
  }
  const total = counted.reduce((sum, one) => sum + one.count, 0);
  return {
    total,
    capped,
    byLocale: counted,
    byPlatform: DEVICE_PLATFORMS.flatMap((platform) => {
      const count = platformsCount.get(platform) ?? 0;
      return count > 0 ? [{ platform, count }] : [];
    }),
    needsConfirmation:
      target.kind === "everyone" || capped || total >= LIMITS.broadcastConfirmAudience,
  };
}

export async function broadcastAudience(target: TargetInput): Promise<BroadcastAudienceDTO> {
  await checkTarget(target);
  return audienceOf(target);
}

export function listSegments(locale: Locale): BroadcastSegmentDTO[] {
  return broadcastSegmentsHook
    .get()
    .map((segment) => ({ id: segment.id, label: segment.label[locale] }));
}

/** A segment's hook may answer in any order and repeat ids: the cursor needs them sorted and unique. */
function ordered(ids: readonly string[], after: string | null): string[] {
  return [...new Set(ids)].filter((id) => after === null || id > after).sort();
}

async function candidatesOf(
  row: BroadcastRow,
  limit: number,
  tx: Tx,
): Promise<{ ids: string[]; cursor: string | null; last: boolean } | "segment_gone"> {
  if (row.targetKind === "segment") {
    const segment = row.targetSegment ? segmentOf(row.targetSegment) : undefined;
    if (!segment) return "segment_gone";
    const answered = await segment.members(row.fanoutCursor, limit);
    const ids = ordered(answered, row.fanoutCursor);
    return {
      ids: await reachableAmong(ids, row.targetLocales, tx),
      cursor: ids.at(-1) ?? row.fanoutCursor,
      last: answered.length < limit,
    };
  }
  const ids = await nextRecipients(audienceKey(targetOfRow(row)), row.fanoutCursor, limit, tx);
  return { ids, cursor: ids.at(-1) ?? row.fanoutCursor, last: ids.length < limit };
}

/**
 * The named accounts are locked before the broadcast's row, then its state
 * is re-read under the lock, so a cancel stops the batch. Answers whether
 * more batches remain.
 */
export async function fanOutBatch(
  id: string,
  now: Date,
  limit: number = LIMITS.fanoutBatch,
  senders?: ChannelSenders,
): Promise<boolean> {
  return withTransaction(async (tx) => {
    const seen = await findBroadcast(id, tx);
    if (!seen || !isRunning(seen, now)) return false;
    const next = await candidatesOf(seen, limit, tx);
    const candidates = next === "segment_gone" ? [] : await onPlatforms(seen, next.ids, tx);
    await lockNamedAccounts(
      [seen.createdBy, seen.scheduledBy, seen.cancelledBy, seen.targetUserId],
      tx,
    );
    const row = await lockBroadcast(id, tx);
    if (!row || !isRunning(row, now)) return false;
    // Another run moved the cursor meanwhile: retry from the new one.
    if (row.fanoutCursor !== seen.fanoutCursor) return true;
    if (next === "segment_gone") {
      await cancelRow(row, "segment_gone", null, now, tx);
      return false;
    }
    const grant =
      row.targetKind === "organization" && row.targetOrganizationId
        ? await targetGrant(row.targetOrganizationId, tx)
        : null;
    // Re-read under the locks, so an account deleted meanwhile drops out.
    const present = await reachableAmong(candidates, row.targetLocales, tx);
    const to =
      row.targetKind !== "organization"
        ? present
        : grant
          ? await stillMembers(grant, present, tx)
          : [];
    await notifyInBulk(
      {
        type: TYPE,
        to,
        params: { broadcastId: id },
        broadcastId: id,
        ...(grant ? { grant } : {}),
        channels: row.channels,
        honourChoices: true,
        platforms: row.targetPlatforms,
        ...(senders ? { senders } : {}),
      },
      tx,
      now,
    );
    const done = next.last || (row.targetKind === "organization" && !grant);
    await updateBroadcastRow(
      id,
      {
        status: done ? "sent" : "sending",
        fanoutCursor: next.cursor,
        ...(done ? { sentAt: now } : {}),
      },
      tx,
    );
    return !done;
  });
}

async function onPlatforms(row: BroadcastRow, ids: string[], tx: Tx): Promise<string[]> {
  if (row.targetPlatforms.length === 0) return ids;
  const devices = await platformsOf(ids, tx);
  return ids.filter((id) => devices.get(id)?.some((one) => row.targetPlatforms.includes(one)));
}

function isRunning(row: BroadcastRow, now: Date): boolean {
  return (
    row.status === "sending" ||
    (row.status === "scheduled" && row.sendAt !== null && row.sendAt <= now)
  );
}

/**
 * `broadcasts-due`, every minute, one run at a time across replicas. The
 * next minute resumes at each broadcast's cursor once the budget is spent.
 */
export async function runDueBroadcasts({
  now = new Date(),
  budgetMs = 40_000,
  batch = LIMITS.fanoutBatch,
  senders,
}: {
  now?: Date;
  budgetMs?: number;
  batch?: number;
  /** A test may pass its own senders. */
  senders?: ChannelSenders;
} = {}): Promise<void> {
  const started = Date.now();
  let running = await dueBroadcastIds(now);
  for (const id of running) await moveToSending(id, now);
  // Round-robin, one batch each per pass, so a large broadcast never starves
  // the others. The first pass ignores the budget, so every run makes progress.
  do {
    const more: string[] = [];
    for (const id of running) if (await fanOutBatch(id, now, batch, senders)) more.push(id);
    running = more;
  } while (running.length > 0 && Date.now() - started < budgetMs);
}

/** Raises the revision, so an edit based on an earlier read is refused. */
async function moveToSending(id: string, now: Date): Promise<void> {
  await withTransaction(async (tx) => {
    const row = await lockBroadcast(id, tx);
    if (row?.status === "scheduled" && isRunning(row, now))
      await updateBroadcastRow(id, { status: "sending" }, tx);
  });
}

/**
 * Runs before the notifications' purge deletes rows older than `age`, so
 * the counts survive in `totals`.
 */
export async function freezeTotalsBeforePurge(age: Age): Promise<number> {
  const ids = await unfrozenAmong(await broadcastsWithRowsOlderThan(age));
  for (const id of ids) {
    const { recipients, tally } = await tallyBroadcast(id);
    await withTransaction(async (tx) => {
      const row = await lockBroadcast(id, tx);
      if (row && !row.totals)
        await updateBroadcastRow(id, { totals: { recipients, counts: countsOf(tally) } }, tx);
    });
  }
  return ids.length;
}
