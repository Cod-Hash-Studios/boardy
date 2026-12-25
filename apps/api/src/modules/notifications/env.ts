import { EMAIL_FIELDS } from "../../config/email";
import { FCM_VARIABLES, FCM_WEB_VARIABLES } from "../../config/push";
import { mintedSecret, vendorSecret } from "../../config/secrets";

export const NOTIFICATIONS_ENV = {
  ...FCM_VARIABLES,
  ...FCM_WEB_VARIABLES,
  ...EMAIL_FIELDS,
  /** Unset, notifications send no email. */
  NOTIFICATIONS_UNSUBSCRIBE_SECRET: mintedSecret(),
  /** Svix's `whsec_…` form. Unset, the webhook route answers 404. */
  RESEND_WEBHOOK_SECRET: vendorSecret("standard-webhooks"),
};
