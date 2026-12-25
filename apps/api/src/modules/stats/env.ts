import { isTimeZone } from "@app/types";
import { z } from "zod";
import { mintedSecret } from "../../config/secrets";

/** Declared here and nowhere else, listed by `config/env.ts`, and named in `.env.example`. */
export const STATS_ENV = {
  /** The key the monitor reads `/internal/stats` with, on the API and the web's relay. Unset, neither serves it. */
  MONITOR_STATS_KEY: mintedSecret(),
  /** One per deployment. A day is the database's `now()` in it, so replicas agree on midnight. */
  STATS_TIME_ZONE: z
    .string()
    .refine(isTimeZone, "an IANA time zone, such as Europe/Paris")
    .default("Europe/Paris"),
  /**
   * `consent` counts only visitors who accepted the banner. `exempt` counts all but those
   * who refused, once the CNIL's self-assessment confirms the exemption.
   */
  STATS_AUDIENCE: z.enum(["consent", "exempt"]).default("consent"),
};
