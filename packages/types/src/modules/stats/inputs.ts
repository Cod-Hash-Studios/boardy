import { z } from "zod";
import { ANALYTICS_EVENTS } from "../../analytics";
import { type CalendarDay, isCalendarDay, monthsBefore } from "../../days";
import { keysOf } from "../../keys";
import { LIMITS } from "../../limits";
import { STATS_PATTERNS } from "../../stats-patterns";
import { STATS_PLATFORMS } from "./enums";

/**
 * A pattern must be one of its platform's `STATS_PATTERNS`, so a path with an id, an
 * e-mail or a query is refused. The referrer is cut to its host. A campaign value is
 * kept only as a short lowercase token.
 */

const UTM_TOKEN = new RegExp(`^[a-z0-9_-]{1,${LIMITS.statsUtmValue}}$`);

/** `null` when the lowercased value is no token. */
function utmTokenOf(value: string | undefined): string | null {
  const lowered = value?.toLowerCase();
  return lowered !== undefined && UTM_TOKEN.test(lowered) ? lowered : null;
}

/** Accepts a URL or a bare host. Never keeps a path or query, nor a host longer than DNS allows. */
function referrerHostOf(value: string | undefined): string | null {
  if (!value) return null;
  for (const candidate of [value, `https://${value}`]) {
    try {
      const url = new URL(candidate);
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      if (url.host.length > LIMITS.statsReferrerHost) return null;
      if (candidate === value || url.host === value.toLowerCase()) return url.host || null;
    } catch {
      // Neither an address nor a host: dropped.
    }
  }
  return null;
}

const utmSchema = z.string().max(LIMITS.statsReferrer).optional().transform(utmTokenOf);

const visitFields = {
  platform: z.enum(STATS_PLATFORMS),
  pattern: z.string().max(LIMITS.statsReferrer),
  /** The visit's first pattern. */
  entry: z.string().max(LIMITS.statsReferrer),
  referrer: z.string().max(LIMITS.statsReferrer).optional().transform(referrerHostOf),
  utmSource: utmSchema,
  utmMedium: utmSchema,
  utmCampaign: utmSchema,
};

function patternsOfPlatform(
  visit: { platform: (typeof STATS_PLATFORMS)[number]; pattern: string; entry: string },
  context: z.RefinementCtx,
): void {
  const known: readonly string[] = STATS_PATTERNS[visit.platform];
  for (const field of ["pattern", "entry"] as const) {
    if (!known.includes(visit[field]))
      context.addIssue({
        code: "custom",
        path: [field],
        message: `not a pattern of the ${visit.platform}'s (STATS_PATTERNS)`,
      });
  }
}

export const statsViewSchema = z.strictObject(visitFields).superRefine(patternsOfPlatform);

export const statsEventSchema = z
  .strictObject({ ...visitFields, name: z.enum(keysOf(ANALYTICS_EVENTS)) })
  .superRefine(patternsOfPlatform);

export type StatsViewInput = z.infer<typeof statsViewSchema>;
export type StatsEventInput = z.infer<typeof statsEventSchema>;

const calendarDay = z
  .string()
  .refine(isCalendarDay, "a day, YYYY-MM-DD")
  .transform((day) => day as CalendarDay);

/**
 * Two reporting-zone days, both included, spanning at most `LIMITS.statsKeptMonths`, as
 * long as counts are kept. Branded, so the numbers take no unchecked window.
 */
export const statsWindowSchema = z
  .object({ from: calendarDay, to: calendarDay })
  .superRefine(spanOf)
  .brand<"StatsWindow">();

function spanOf(window: { from: CalendarDay; to: CalendarDay }, context: z.RefinementCtx): void {
  if (window.from > window.to)
    context.addIssue({
      code: "custom",
      path: ["from"],
      message: "the window's first day comes after its last",
    });
  else if (window.from < monthsBefore(window.to, LIMITS.statsKeptMonths))
    context.addIssue({
      code: "custom",
      path: ["from"],
      message: `a window spans ${LIMITS.statsKeptMonths} months at most`,
    });
}

/** Both days or neither. With neither, `statsNumbers()` picks the window and refuses a `to` after today. */
export const statsWindowQuerySchema = z
  .object({ from: calendarDay.optional(), to: calendarDay.optional() })
  .superRefine((query, context) => {
    if (query.from === undefined && query.to === undefined) return;
    if (query.from === undefined || query.to === undefined) {
      context.addIssue({
        code: "custom",
        path: [query.from === undefined ? "from" : "to"],
        message: "a window names both its days, or neither",
      });
      return;
    }
    spanOf({ from: query.from, to: query.to }, context);
  });

export type StatsWindowQuery = z.infer<typeof statsWindowQuerySchema>;

export type StatsWindow = z.infer<typeof statsWindowSchema>;
