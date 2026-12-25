import { LIMITS, type Locale, NOTIFICATION_TYPES, type NotificationRegistry } from "@app/types";
import { clipped } from "../../common/clipped";
import type { FcmSender } from "../../integrations/fcm";
import type { ChannelSender } from "./channel";
import { deleteDeadDevice, findDeviceAddress } from "./queries";
import { inboxSummary } from "./summary";

/*
 * Only the words (or the generic line), the id, the link and the
 * organization leave for Google: nothing else about the person.
 */

/** For a `privatePush` type, so its words pass neither Google nor Apple. */
export const GENERIC_PUSH: Record<Locale, { title: string; body: string }> = {
  fr: { title: "Nouvelle notification", body: "Ouvre l'application pour la lire." },
  en: { title: "New notification", body: "Open the app to read it." },
};

/** Five rounds of the longest send at most, well within `DELIVERY_LEASE_SECONDS`. */
const PUSH_CLAIM = 50;
const PUSH_AT_ONCE = 10;

/** Keeps a message under FCM's 4 KB. */
const cut = (body: string) => clipped(body, LIMITS.pushBodyChars);

export function createPushSender(
  fcm: FcmSender,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): ChannelSender {
  return {
    // Four requests of three seconds at most (`FCM_TIMEOUT_MS`).
    deadlineSeconds: 15,
    // FCM has no batch, but takes sends side by side (HTTP v1).
    concurrent: { claim: PUSH_CLAIM, atOnce: PUSH_AT_ONCE },
    async send(delivery, message, recipient) {
      const device = delivery.deviceId ? await findDeviceAddress(delivery.deviceId) : null;
      if (!delivery.deviceId || !device) return { kind: "failed", code: "no_device" };
      // Read at send, so the badge matches the bell.
      const badge = (await inboxSummary(recipient.userId, registry)).unread;
      const words = message.privatePush ? GENERIC_PUSH[message.locale] : message;
      const outcome = await fcm.send({
        fid: device.fid,
        title: words.title,
        body: cut(words.body),
        data: {
          notificationId: message.notificationId,
          link: message.link,
          ...(message.organizationId ? { organizationId: message.organizationId } : {}),
        },
        collapseKey: message.notificationId,
        androidChannel: message.category,
        badge,
      });
      switch (outcome.kind) {
        case "sent":
          return { kind: "sent", providerRef: outcome.name };
        case "dead":
          // Unless the device was re-uploaded with a fresh FID meanwhile.
          await deleteDeadDevice({ id: delivery.deviceId, fid: device.fid });
          return { kind: "failed", code: outcome.code };
        case "credentials":
          return {
            kind: "failed",
            code: outcome.code,
            alarm:
              "FCM refused the credentials: the APNs or web push key in Firebase, or the service account",
          };
        default:
          return outcome;
      }
    },
  };
}
