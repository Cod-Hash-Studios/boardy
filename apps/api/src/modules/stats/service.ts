import type { CalendarDay, ConsentChoice } from "@app/types";
import type { StatsNumbersDTO } from "@app/types/modules/stats/dto";
import type { StatsPlatform } from "@app/types/modules/stats/enums";
import {
  type StatsEventInput,
  type StatsViewInput,
  type StatsWindow,
  type StatsWindowQuery,
  statsWindowSchema,
} from "@app/types/modules/stats/inputs";
import { addDays, dayIn } from "@app/utils/calendar";
import { MINUTE, secondsOf } from "@app/utils/time";
import { isbot } from "isbot";
import { addressBudgetKey, type ClientAddress, visitorHash } from "../../common/client-ip";
import { AppError, issueAt, rateLimited } from "../../common/errors";
import { log } from "../../common/logger";
import { reportError } from "../../common/observability";
import { env } from "../../config/env";
import { type Tx, withTransaction } from "../../db/tenant";
import { consumeThrottle, type ThrottleRule } from "../rate-limit";
import { toStatsNumbersDTO } from "./mappers";
import { productNumbers } from "./numbers";
import {
  deleteSaltOfEmptyDay,
  insertRawEvent,
  insertRawView,
  pastDays,
  type RawVisit,
  recordActivityDay,
  reportingToday,
  rollUpDayPart,
  STATS_ROLLUP_PARTS,
  todaySalt,
  visitorsBehind,
} from "./queries";

/**
 * First-party statistics with nothing stored on the device. A visitor is
 * `sha256(salt ‖ address ‖ user agent)` under the day's salt, which maintenance deletes
 * with the day's raw rows once they are counts.
 */

/** `consent` counts those who accepted the banner, `exempt` all but those who refused. */
export type StatsAudience = typeof env.STATS_AUDIENCE;

export interface Visit {
  clientAddress: ClientAddress | null;
  userAgent: string | null;
  /** From the consent cookie, `null` when it holds none. */
  consent: ConsentChoice | null;
}

/** Per address: a page's views, and far more than a person browses. */
export const STATS_WRITES: ThrottleRule = {
  policy: "stats",
  limit: 120,
  windowSeconds: secondsOf(MINUTE),
};

/** Past this many visitors a day, an address's further views count as its last visitor's. */
export const VISITORS_PER_ADDRESS = 20;

/**
 * One bucket shared by every view with no address, sized as 20 addresses, the factor
 * `VISITORS_PER_ADDRESS` already allows. Without a bound, anyone could write a row a request.
 */
export const STATS_WRITES_UNKNOWN: ThrottleRule = {
  ...STATS_WRITES,
  limit: STATS_WRITES.limit * VISITORS_PER_ADDRESS,
};

/** Warn once per process. A test resets it. */
export const unknownAddress = { warned: false };

/** Never a robot, never past a refusal. */
export function counted(visit: Visit, audience: StatsAudience): boolean {
  if (!visit.userAgent || isbot(visit.userAgent)) return false;
  return audience === "exempt" ? visit.consent !== "denied" : visit.consent === "granted";
}

const sha256 = (...parts: string[]) =>
  new Bun.CryptoHasher("sha256").update(parts.join("\u0000")).digest("hex");

const freshSalt = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");

/** Hashed under the day's salt, with the visitor capped per address. */
async function rawVisitOf(visit: Visit, input: StatsViewInput, tx: Tx): Promise<RawVisit> {
  const { day, salt } = await todaySalt(env.STATS_TIME_ZONE, freshSalt(), tx);
  // The cap's source is the budget's key, an IPv6 /64. The visitor hashes the whole address.
  const source = sha256(
    salt,
    visit.clientAddress === null ? "" : addressBudgetKey(visit.clientAddress),
  );
  let visitor = visitorHash(salt, visit.clientAddress, visit.userAgent ?? "");
  // Views with no address are told apart by user agent alone. Capping them would cap
  // the whole audience at 20 a day.
  if (visit.clientAddress !== null) {
    const seen = await visitorsBehind(day, source, VISITORS_PER_ADDRESS, tx);
    if (seen.length >= VISITORS_PER_ADDRESS && !seen.includes(visitor))
      visitor = seen[VISITORS_PER_ADDRESS - 1] as string;
  }
  return {
    day,
    visitor,
    source,
    platform: input.platform,
    pattern: input.pattern,
    entry: input.entry,
    referrerHost: input.referrer,
    utmSource: input.utmSource,
    utmMedium: input.utmMedium,
    utmCampaign: input.utmCampaign,
  };
}

/**
 * A request with no address at all spends the shared `STATS_WRITES_UNKNOWN` bucket, said
 * once per process. A trusted header the edge does not write cannot be seen here: every
 * visitor then shares the web server's address (`common/client-ip.ts` warns of it).
 */
async function spend(clientAddress: ClientAddress | null): Promise<void> {
  if (clientAddress === null && !unknownAddress.warned) {
    unknownAddress.warned = true;
    log.warn(
      "a statistics request carried no client address, neither a trusted header nor a socket peer: such views share one budget sized for a site and the visitors' cap per address is not applied to them",
    );
  }
  const spent = await consumeThrottle(
    `stats:${addressBudgetKey(clientAddress)}`,
    clientAddress === null ? STATS_WRITES_UNKNOWN : STATS_WRITES,
  );
  if (!spent.allowed) throw rateLimited("Too many views from this address", spent.throttled);
}

/** Counted when the visit may be. The answer says nothing either way. */
export async function countView(
  visit: Visit,
  input: StatsViewInput,
  audience: StatsAudience = env.STATS_AUDIENCE,
): Promise<void> {
  await spend(visit.clientAddress);
  if (!counted(visit, audience)) return;
  await withTransaction(async (tx) => insertRawView(await rawVisitOf(visit, input, tx), tx));
}

/** A funnel step by its registry name, with no property. */
export async function countEvent(
  visit: Visit,
  input: StatsEventInput,
  audience: StatsAudience = env.STATS_AUDIENCE,
): Promise<void> {
  await spend(visit.clientAddress);
  if (!counted(visit, audience)) return;
  await withTransaction(async (tx) =>
    insertRawEvent({ ...(await rawVisitOf(visit, input, tx)), name: input.name }, tx),
  );
}

/**
 * Lets a process skip the write after the first request of the day. Cleared when the
 * process's day passes. The row's day is the database's, and its key is the real guard.
 */
const written = { day: "", keys: new Set<string>() };

/**
 * Written once a day per process. A failure is reported, never answered, since the
 * request it rides on is not about statistics.
 */
export async function recordActivity(
  personId: string,
  platform: StatsPlatform,
  now = new Date(),
): Promise<void> {
  const day = dayIn(now, env.STATS_TIME_ZONE);
  if (written.day !== day) {
    written.day = day;
    written.keys.clear();
  }
  const key = `${personId}:${platform}`;
  if (written.keys.has(key)) return;
  try {
    // Remembered only when the database's day is the process's. A host clock running
    // ahead would otherwise skip the database's next day.
    if ((await recordActivityDay(personId, platform, env.STATS_TIME_ZONE)) === day)
      written.keys.add(key);
  } catch (error) {
    reportError("a day of activity was not written", error, { userId: personId });
  }
}

export interface RolledUp {
  rolledUp: number;
  failed: string[];
}

/**
 * Rolls up each past day one visitor part at a time, each part one transaction under the
 * day's lock, then deletes the salt once no raw row is left. A failed day is reported and
 * left for the next run.
 */
export async function rollUpPastDays(zone = env.STATS_TIME_ZONE): Promise<RolledUp> {
  const outcome: RolledUp = { rolledUp: 0, failed: [] };
  for (const day of await pastDays(zone)) {
    try {
      for (const part of STATS_ROLLUP_PARTS)
        await withTransaction((tx) => rollUpDayPart(day, part, tx));
      if (await withTransaction((tx) => deleteSaltOfEmptyDay(day, tx))) outcome.rolledUp++;
      else outcome.failed.push(day);
    } catch (error) {
      reportError("a day of the statistics was not rolled up", error, { job: "stats-rollup" });
      outcome.failed.push(day);
    }
  }
  return outcome;
}

export const DEFAULT_WINDOW_DAYS = 30;

/**
 * The route's `forPlatformAdmin()` guard admits no one else. With no window, the 30 days
 * ending today in the reporting zone, by the database's clock. A window ending after
 * today is refused, since those days are not written yet.
 */
export async function statsNumbers(query: StatsWindowQuery): Promise<StatsNumbersDTO> {
  const zone = env.STATS_TIME_ZONE;
  const today = (await reportingToday(zone)) as CalendarDay;
  if (query.to !== undefined && query.to > today)
    throw new AppError("The window ends after today", "VALIDATION_ERROR", {
      issues: [issueAt("query", ["to"], `a day after today in ${zone}`)],
    });
  const window: StatsWindow = statsWindowSchema.parse(
    query.from !== undefined && query.to !== undefined
      ? query
      : { from: addDays(today, -(DEFAULT_WINDOW_DAYS - 1)), to: today },
  );
  return toStatsNumbersDTO(await productNumbers(window, undefined, zone));
}
