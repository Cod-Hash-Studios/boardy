import { log } from "../../common/logger";
import { deploymentNeeds } from "../../common/requirements";
import { env } from "../../config/env";

/**
 * Push is optional: without FCM's service account, boot warns and push
 * deliveries skip as `unconfigured`. The web's keys alone also warn, since
 * the web then shows no push switch.
 */
export function checkPush(): void {
  const { warned } = deploymentNeeds([
    {
      feature: "push needs FCM_PROJECT_ID, FCM_CLIENT_EMAIL and FCM_PRIVATE_KEY",
      required: false,
      configured: env.fcm !== null,
    },
    {
      feature: "web push needs FCM's service account beside FCM_WEB_*",
      required: false,
      configured: !env.webPushKeysAlone,
    },
  ]);
  if (warned.length > 0)
    log.warn("push is off: its deliveries are skipped unconfigured", { features: warned });
}
