import { log } from "../../common/logger";
import { type Deployment, deploymentNeeds } from "../../common/requirements";
import { env } from "../../config/env";
import { browserInstalled } from "../../integrations/headless-browser";

export interface ScreensInputs extends Deployment {
  screensOrigin: string;
  appOrigin: string;
  signingSecret: boolean;
  /** Whether headless Chromium is installed, which draws images and exports. */
  browser: boolean;
}

/**
 * The screens' origin is what keeps a screen's script from the app's session: in production it is https, another host than the app's, and its
 * addresses are signed with a secret of their own. Each refuses the boot.
 */
export function screensProblems(inputs: ScreensInputs): { refused: string[]; warned: string[] } {
  const screens = new URL(inputs.screensOrigin);
  const app = new URL(inputs.appOrigin);
  return deploymentNeeds(
    [
      {
        feature:
          "SCREENS_ORIGIN is the app's own origin: a screen's script would run beside the session",
        required: true,
        configured: screens.origin !== app.origin,
      },
      {
        feature: "SCREENS_ORIGIN serves screens over https in production",
        required: true,
        configured: screens.protocol === "https:",
      },
      {
        feature:
          "SCREENS_ORIGIN is another host than the app's, so no cookie of the app's reaches it",
        required: true,
        configured: screens.hostname !== app.hostname,
      },
      {
        feature: "SCREENS_SIGNING_SECRET signs the screens' addresses",
        required: true,
        configured: inputs.signingSecret,
      },
      {
        feature: "headless Chromium draws screens' images and exports: none is installed",
        required: false,
        configured: inputs.browser,
      },
    ],
    inputs,
  );
}

/** Called by `registerModuleHooks()` in both processes. */
export function checkScreens(): void {
  const { refused, warned } = screensProblems({
    screensOrigin: env.SCREENS_ORIGIN,
    appOrigin: env.authOrigin,
    signingSecret: env.SCREENS_SIGNING_SECRET !== undefined,
    browser: browserInstalled(),
    production: env.isProduction,
    loopbackOnly: env.E2E_LOOPBACK_ONLY,
  });
  if (warned.length > 0)
    log.warn("the screens' origin is not set for production", { needs: warned });
  if (refused.length > 0)
    throw new Error(
      `The screens' origin is refused:\n${refused.map((p) => `  • ${p}`).join("\n")}`,
    );
}
