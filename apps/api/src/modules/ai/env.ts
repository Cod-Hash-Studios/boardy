import { AI_VARIABLES } from "../../config/ai";
import { mintedSecret } from "../../config/secrets";

/** Each variable is declared here alone and named in `.env.example`. */
export const AI_ENV = {
  ...AI_VARIABLES,
  /**
   * Each callback's token derives from it and the run's id. Unset, or on a loopback origin, no
   * callback is asked for and every run completes by polling.
   */
  AI_WEBHOOK_SECRET: mintedSecret(),
};
