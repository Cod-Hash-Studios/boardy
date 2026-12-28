import { z } from "zod";
import { mintedSecret } from "../../config/secrets";

/** The hosted agent, on once both are set. */
export const HOSTED_ENV = {
  /** The runner's origin on the private network, never a public one. */
  RUNNER_URL: z.url({ protocol: /^https?$/ }).optional(),
  /** What the API opens the runner with, the same on both. */
  RUNNER_TOKEN: mintedSecret(),
};
