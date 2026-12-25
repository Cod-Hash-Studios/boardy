import { z } from "zod";
import { ANALYTICS_EVENTS } from "../../analytics";
import { keysOf } from "../../keys";
import { openEnum } from "../../open-enum";
import { STATS_PLATFORMS } from "./enums";

/*
 * Days are in the reporting zone. A figure from before the kept months is `null`, unknown and
 * never zero. Visitor figures are estimates, sums of daily distinct visitors.
 */

const day = z.iso.date();

const compared = <S extends z.ZodType>(figure: S) =>
  z.object({ current: figure, previous: figure });

/** By the platform of the first day of use. The rest's platform is unknown. */
const platformCountsSchema = z.object({
  total: z.number().int(),
  web: z.number().int(),
  mobile: z.number().int(),
});

const visitorStagesSchema = z.object({
  visitors: z.number().int(),
  signUpPage: z.number().int(),
  signUpStarted: z.number().int(),
  onboarding: z.array(
    z.object({ step: openEnum(keysOf(ANALYTICS_EVENTS)), visitors: z.number().int() }),
  ),
});

const stagesSchema = compared(visitorStagesSchema.nullable());

const moneySchema = z.object({
  /** In the currency's minor unit, never added to another source's. */
  amountMinor: z.number().int(),
  currency: z.string(),
});

export const statsNumbersSchema = z
  .object({
    window: z.object({
      from: day,
      to: day,
      previousFrom: day,
      previousTo: day,
      zone: z.string(),
    }),
    visitors: z.object({
      total: stagesSchema,
      byPlatform: z.array(z.object({ platform: z.enum(STATS_PLATFORMS), stages: stagesSchema })),
      /** The campaign's source, else the referrer's host. */
      byChannel: z.array(z.object({ channel: z.string().nullable(), stages: stagesSchema })),
      byEntry: z.array(z.object({ entry: z.string(), stages: stagesSchema })),
    }),
    persons: z.object({
      signedUp: compared(platformCountsSchema),
      onboarded: compared(platformCountsSchema),
      activated: compared(platformCountsSchema),
      /** `null` with no source of money. */
      trial: compared(platformCountsSchema).nullable(),
      paying: compared(platformCountsSchema).nullable(),
    }),
    organizations: z.object({
      created: compared(z.number().int()),
      active: compared(z.number().int().nullable()),
      activated: compared(z.number().int()),
    }),
    actives: z.object({
      daily: compared(z.number().int().nullable()),
      weekly: compared(z.number().int().nullable()),
      monthly: compared(z.number().int().nullable()),
      lapsed: compared(z.number().int().nullable()),
    }),
    /** In 7-day blocks. `retained[k]` counts those active `k` blocks later. */
    cohorts: z.array(
      z.object({
        from: day,
        size: z.number().int(),
        retained: z.array(z.number().int()).nullable(),
      }),
    ),
    /** Never summed across sources. `null` with no source. */
    revenue: z
      .array(
        z.object({
          name: z.string(),
          platform: z.enum(STATS_PLATFORMS),
          figures: compared(
            z.object({
              trialsStarted: z.number().int(),
              paying: z.number().int(),
              monthlyRevenue: moneySchema,
            }),
          ),
        }),
      )
      .nullable(),
  })
  .meta({ id: "StatsNumbersDTO" });
export type StatsNumbersDTO = z.infer<typeof statsNumbersSchema>;
