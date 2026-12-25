import { LIMITS } from "@app/types";
import { z } from "zod";

/** the monitor' own default (its README, "Stats contract"). */
const MONITOR_DEFAULT_WINDOW_HOURS = 3;

/**
 * the monitor' Stats contract: whole hours ending at the database's clock, at most
 * `LIMITS.statsMonitorWindowHours`. Branded, so the figures take no unchecked window.
 */
export const monitorWindowSchema = z
  .object({
    // Digits only: `Number()` would accept `1e3`, `0x10` and ` 3 `.
    window_hours: z
      .string()
      .regex(/^[1-9][0-9]*$/)
      .pipe(z.coerce.number<string>().int().max(LIMITS.statsMonitorWindowHours))
      .optional()
      .transform((hours) => hours ?? MONITOR_DEFAULT_WINDOW_HOURS),
  })
  .brand<"MonitorWindow">();

export type MonitorWindow = z.infer<typeof monitorWindowSchema>;
