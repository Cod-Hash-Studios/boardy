import {
  type AnalyticsEvent,
  type CalendarDay,
  LIMITS,
  partsOf,
  type STATS_PATTERNS,
} from "@app/types";
import { STATS_PLATFORMS, type StatsPlatform } from "@app/types/modules/stats/enums";
import type { StatsWindow } from "@app/types/modules/stats/inputs";
import { addDays, dayStartIn } from "@app/utils/calendar";
import { DAY } from "@app/utils/time";
import { env } from "../../config/env";
import {
  type RevenueFigures,
  type StatsBounds,
  type StatsDefinitions,
  statsDefinitions,
} from "./definitions";
import {
  cohortRows,
  firstKeptDay,
  firstPlatforms,
  liveOrganizationsAmong,
  onboardedIds,
  organizationsActive,
  organizationsCreated,
  personsActive,
  personsAmong,
  personsLapsed,
  signedUpIds,
  type VisitorRow,
  visitorRows,
} from "./queries";

/**
 * A window's numbers, each beside the previous period's. The visitor half comes from the
 * daily counts, the person half from the product's tables and its hooks.
 */

/** The mobile app has no sign-up page yet. */
export const SIGN_UP_PAGES: {
  readonly [P in StatsPlatform]: readonly (typeof STATS_PATTERNS)[P][number][];
} = { web: ["/login"], mobile: [] };

/**
 * Between the sign-up page and an account. The web's sign-in form sends it once a page
 * load, when a code is first asked for or Google's button is pressed.
 */
export const SIGN_UP_STARTED: AnalyticsEvent = "sign_up_started";

export interface Compared<T> {
  current: T;
  previous: T;
}

/** Persons in all, and by the platform of their first day of activity. */
export type PlatformCounts = { total: number } & Record<StatsPlatform, number>;

/** Sums of daily distinct visitors, so an estimate. */
export interface VisitorStages {
  visitors: number;
  signUpPage: number;
  signUpStarted: number;
  onboarding: { step: AnalyticsEvent; visitors: number }[];
}

export interface ProductNumbers {
  window: {
    from: CalendarDay;
    to: CalendarDay;
    previousFrom: CalendarDay;
    previousTo: CalendarDay;
    zone: string;
  };
  /** `null` for a period older than the purged tables keep. */
  visitors: {
    total: Compared<VisitorStages | null>;
    byPlatform: { platform: StatsPlatform; stages: Compared<VisitorStages | null> }[];
    byChannel: { channel: string | null; stages: Compared<VisitorStages | null> }[];
    byEntry: { entry: string; stages: Compared<VisitorStages | null> }[];
  };
  persons: {
    signedUp: Compared<PlatformCounts>;
    onboarded: Compared<PlatformCounts>;
    activated: Compared<PlatformCounts>;
    /** `null` with no source of money. */
    trial: Compared<PlatformCounts> | null;
    paying: Compared<PlatformCounts> | null;
  };
  organizations: {
    created: Compared<number>;
    active: Compared<number | null>;
    activated: Compared<number>;
  };
  actives: {
    /** Active on the period's last day, in its last 7 days, in its last 30. */
    daily: Compared<number | null>;
    weekly: Compared<number | null>;
    monthly: Compared<number | null>;
    /** Active in the period before and on no day of this one. */
    lapsed: Compared<number | null>;
  };
  /** Blocks of 7 days from the window's first. `retained[k]` is those active `k` blocks after. */
  cohorts: { from: CalendarDay; size: number; retained: number[] | null }[];
  /** Never summed across sources. `null` with no source. */
  revenue: { name: string; platform: StatsPlatform; figures: Compared<RevenueFigures> }[] | null;
}

/** Both ends included. */
const lengthOf = (from: CalendarDay, to: CalendarDay): number => {
  const utc = (day: CalendarDay) => {
    const { year, month, day: date } = partsOf(day);
    return Date.UTC(year, month - 1, date);
  };
  return Math.round((utc(to) - utc(from)) / DAY) + 1;
};

/** `to`'s next day is excluded. */
const boundsOf = (from: CalendarDay, to: CalendarDay, zone: string): StatsBounds => ({
  from: dayStartIn(from, zone),
  to: dayStartIn(addDays(to, 1), zone),
});

/** Each id once, by the platform of its first day. */
const countsOf = (
  ids: readonly string[],
  platforms: Map<string, StatsPlatform>,
): PlatformCounts => {
  const counts: PlatformCounts = { total: 0, web: 0, mobile: 0 };
  for (const id of new Set(ids)) {
    counts.total++;
    const platform = platforms.get(id);
    if (platform) counts[platform]++;
  }
  return counts;
};

function stagesOf(rows: readonly VisitorRow[], steps: readonly AnalyticsEvent[]): VisitorStages {
  const stages: VisitorStages = {
    visitors: 0,
    signUpPage: 0,
    signUpStarted: 0,
    onboarding: steps.map((step) => ({ step, visitors: 0 })),
  };
  for (const row of rows) {
    if (row.stage === null) {
      if (row.pattern === row.entry) stages.visitors += row.visitors;
      const pages: readonly string[] = SIGN_UP_PAGES[row.platform];
      if (pages.includes(row.pattern)) stages.signUpPage += row.visitors;
    } else if (row.stage === SIGN_UP_STARTED) stages.signUpStarted += row.visitors;
    for (const step of stages.onboarding)
      if (row.stage === step.step) step.visitors += row.visitors;
  }
  return stages;
}

/** Which periods the purge has not reached yet. */
type Held = Compared<boolean>;

/** A period the purge reached is `null`. */
const comparedStages = (
  rows: readonly VisitorRow[],
  steps: readonly AnalyticsEvent[],
  held: Held,
): Compared<VisitorStages | null> => ({
  current: held.current
    ? stagesOf(
        rows.filter((row) => row.current),
        steps,
      )
    : null,
  previous: held.previous
    ? stagesOf(
        rows.filter((row) => !row.current),
        steps,
      )
    : null,
});

/** Groups keep the order first met. */
function grouped<K>(
  rows: readonly VisitorRow[],
  key: (row: VisitorRow) => K,
  steps: readonly AnalyticsEvent[],
  held: Held,
): { key: K; stages: Compared<VisitorStages | null> }[] {
  const groups = new Map<K, VisitorRow[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return [...groups].map(([group, of]) => ({
    key: group,
    stages: comparedStages(of, steps, held),
  }));
}

/** Each source asked once a period, outside any transaction. */
async function revenueOf(
  sources: StatsDefinitions["revenueSources"],
  current: StatsBounds,
  previous: StatsBounds,
): Promise<ProductNumbers["revenue"]> {
  if (sources.length === 0) return null;
  return Promise.all(
    sources.map(async (source) => ({
      name: source.name,
      platform: source.platform,
      figures: {
        current: await source.answer(current),
        previous: await source.answer(previous),
      },
    })),
  );
}

/** A count of persons, never money, so it may be summed across sources. */
const sourcesCounted = (
  revenue: NonNullable<ProductNumbers["revenue"]>,
  figure: "trialsStarted" | "paying",
  period: keyof Compared<unknown>,
): PlatformCounts => {
  const counts: PlatformCounts = { total: 0, web: 0, mobile: 0 };
  for (const { platform, figures } of revenue) {
    counts.total += figures[period][figure];
    counts[platform] += figures[period][figure];
  }
  return counts;
};

/** `null` when the purge took days from `from` on. */
const keptFrom = async <T>(
  firstKept: string,
  from: CalendarDay,
  read: () => Promise<T>,
): Promise<T | null> => (from >= firstKept ? read() : null);

/** That day, its last 7 days, its last 30. */
const activesEnding = async (to: CalendarDay, firstKept: string) => ({
  daily: await keptFrom(firstKept, to, () => personsActive(to, to)),
  weekly: await keptFrom(firstKept, addDays(to, -6), () => personsActive(addDays(to, -6), to)),
  monthly: await keptFrom(firstKept, addDays(to, -29), () => personsActive(addDays(to, -29), to)),
});

async function cohortsOf(
  from: CalendarDay,
  to: CalendarDay,
  bounds: StatsBounds,
  zone: string,
  held: boolean,
): Promise<ProductNumbers["cohorts"]> {
  const blocks = Math.ceil(lengthOf(from, to) / 7);
  const { sizes, active } = await cohortRows({ from, to }, bounds, zone);
  return [...sizes]
    .sort((a, b) => a.block - b.block)
    .map(({ block, persons }) => ({
      from: addDays(from, block * 7),
      size: persons,
      retained: !held
        ? null
        : Array.from(
            { length: blocks - block },
            (_, week) =>
              active.find((row) => row.block === block && row.week === block + week)?.persons ?? 0,
          ),
    }));
}

/** Read by the definitions the hooks hold. */
export async function productNumbers(
  window: StatsWindow,
  definitions: StatsDefinitions = statsDefinitions(),
  zone: string = env.STATS_TIME_ZONE,
): Promise<ProductNumbers> {
  const { from, to } = window;
  const length = lengthOf(from, to);
  const previousFrom = addDays(from, -length);
  const previousTo = addDays(from, -1);
  const current = boundsOf(from, to, zone);
  const previous = boundsOf(previousFrom, previousTo, zone);
  const steps = definitions.onboardingSteps;
  const firstKept = await firstKeptDay(zone, LIMITS.statsKeptMonths);
  const held: Held = { current: from >= firstKept, previous: previousFrom >= firstKept };

  const rows = await visitorRows(
    { previousFrom, from, to },
    [...new Set(STATS_PLATFORMS.flatMap((platform) => SIGN_UP_PAGES[platform]))],
    [SIGN_UP_STARTED, ...steps],
  );
  const both = async <T>(read: (bounds: StatsBounds) => Promise<T>): Promise<Compared<T>> => ({
    current: await read(current),
    previous: await read(previous),
  });
  const signedUp = await both((bounds) => signedUpIds(bounds));
  const onboarded = await both((bounds) => onboardedIds(bounds));
  // The product's own meaning, guests left out as in every person figure.
  const activated = await both(async (bounds) => {
    const { persons, organizations } = await definitions.activatedSince(bounds);
    return { persons: [...(await personsAmong(persons))], organizations };
  });
  const platforms = await firstPlatforms([
    ...new Set([
      ...signedUp.current,
      ...signedUp.previous,
      ...onboarded.current,
      ...onboarded.previous,
      ...activated.current.persons,
      ...activated.previous.persons,
    ]),
  ]);
  const persons = (ids: Compared<readonly string[]>): Compared<PlatformCounts> => ({
    current: countsOf(ids.current, platforms),
    previous: countsOf(ids.previous, platforms),
  });
  const revenue = await revenueOf(definitions.revenueSources, current, previous);
  const counted = (figure: "trialsStarted" | "paying") =>
    revenue && {
      current: sourcesCounted(revenue, figure, "current"),
      previous: sourcesCounted(revenue, figure, "previous"),
    };
  const actives = {
    current: await activesEnding(to, firstKept),
    previous: await activesEnding(previousTo, firstKept),
  };
  const beforePrevious = { from: addDays(previousFrom, -length), to: addDays(previousFrom, -1) };

  return {
    window: { from, to, previousFrom, previousTo, zone },
    visitors: {
      total: comparedStages(rows, steps, held),
      byPlatform: STATS_PLATFORMS.map((platform) => ({
        platform,
        stages: comparedStages(
          rows.filter((row) => row.platform === platform),
          steps,
          held,
        ),
      })),
      byChannel: grouped(rows, (row) => row.channel, steps, held).map(({ key, stages }) => ({
        channel: key,
        stages,
      })),
      byEntry: grouped(rows, (row) => row.entry, steps, held).map(({ key, stages }) => ({
        entry: key,
        stages,
      })),
    },
    persons: {
      signedUp: persons(signedUp),
      onboarded: persons(onboarded),
      activated: persons({
        current: activated.current.persons,
        previous: activated.previous.persons,
      }),
      trial: counted("trialsStarted"),
      paying: counted("paying"),
    },
    organizations: {
      created: {
        current: await organizationsCreated(current),
        previous: await organizationsCreated(previous),
      },
      active: {
        current: await keptFrom(firstKept, from, () => organizationsActive(from, to)),
        previous: await keptFrom(firstKept, previousFrom, () =>
          organizationsActive(previousFrom, previousTo),
        ),
      },
      activated: {
        current: await liveOrganizationsAmong([...new Set(activated.current.organizations)]),
        previous: await liveOrganizationsAmong([...new Set(activated.previous.organizations)]),
      },
    },
    actives: {
      daily: { current: actives.current.daily, previous: actives.previous.daily },
      weekly: { current: actives.current.weekly, previous: actives.previous.weekly },
      monthly: { current: actives.current.monthly, previous: actives.previous.monthly },
      lapsed: {
        current: await keptFrom(firstKept, previousFrom, () =>
          personsLapsed({ from: previousFrom, to: previousTo }, { from, to }),
        ),
        previous: await keptFrom(firstKept, beforePrevious.from, () =>
          personsLapsed(beforePrevious, { from: previousFrom, to: previousTo }),
        ),
      },
    },
    cohorts: await cohortsOf(from, to, current, zone, held.current),
    revenue,
  };
}
