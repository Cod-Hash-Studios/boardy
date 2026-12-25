import { createHash } from "node:crypto";
import { createElement } from "react";
import { render } from "react-email";
import { env } from "../../config/env";
import {
  type EmailMessage,
  EmailRefused,
  RESEND_BATCH_LIMIT,
  sendBatchWithResend,
  sendWithResend,
} from "../../integrations/resend/client";
import { type EmailBudget, emailBudget, pauseDrain, spendShared, waitForBudget } from "./budget";
import type { ChannelSender, NotificationMessage, Outgoing, SendOutcome } from "./channel";
import { NotificationEmail } from "./templates";
import { unsubscribeToken } from "./unsubscribe";

/*
 * The delivery's id is Resend's `Idempotency-Key`, so a resend never sends
 * twice. An optional type carries RFC 8058's one-click `List-Unsubscribe`.
 */

export const ONE_CLICK_PATH = "/api/v1/public/notifications/unsubscribe";

/** One-second waits per `admit()`. The drain calls `admit()` again until its slice ends. */
const DRAIN_BUDGET_WAITS = 3;

export interface EmailChannelOptions {
  send?: typeof sendWithResend;
  sendBatch?: typeof sendBatchWithResend;
  /** Defaults to `NOTIFICATIONS_UNSUBSCRIBE_SECRET`. */
  secret?: string;
  /** The web's origin, which also proxies the API. */
  origin?: string;
  budget?: EmailBudget;
}

export async function emailOf(
  outgoing: Outgoing,
  options: { secret?: string; origin: string; appName: string },
): Promise<EmailMessage> {
  const { message, recipient } = outgoing;
  const at = (path: string) => new URL(path, options.origin).toString();
  const token =
    message.optional && options.secret
      ? unsubscribeToken(recipient.userId, message.type, options.secret)
      : null;
  const query = token ? `?token=${encodeURIComponent(token)}` : "";
  const element = createElement(NotificationEmail, {
    locale: message.locale,
    appName: options.appName,
    title: message.title,
    body: message.body,
    url: at(`/${message.locale}${message.link}`),
    preferencesUrl: at(`/${message.locale}/notifications`),
    unsubscribeUrl: token ? at(`/${message.locale}/notifications/unsubscribe${query}`) : null,
  });
  return {
    to: recipient.email,
    subject: message.title,
    html: await render(element),
    ...(token
      ? {
          headers: {
            "List-Unsubscribe": `<${at(`${ONE_CLICK_PATH}${query}`)}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }
      : {}),
  };
}

/** Resend's 409 while the key's first request runs. Its docs call it safe to retry. */
const STILL_PROCESSING = "resend_concurrent_idempotent_requests";

/** No verdict (no answer, a 5xx) is `unanswered`, since Resend may have taken the send. A 429 took nothing. */
function outcomeOf(error: unknown): SendOutcome {
  if (!(error instanceof EmailRefused)) throw error;
  if (error.code === STILL_PROCESSING) return { kind: "transient", code: error.code };
  return error.transient
    ? {
        kind: "transient",
        code: error.code,
        ...(error.retryAfterMs ? { retryAfterMs: error.retryAfterMs } : {}),
        ...(error.status === 429 ? { throttled: true as const } : { unanswered: true as const }),
      }
    : { kind: "failed", code: error.code };
}

/** Sorted, so the same deliveries give the same key in any order. */
function batchKey(outgoing: readonly Outgoing[]): string {
  const ids = outgoing.map(({ delivery }) => delivery.id).sort();
  return `batch-${createHash("sha256").update(ids.join(",")).digest("hex")}`;
}

export function emailChannelSender(options: EmailChannelOptions = {}): ChannelSender {
  const send = options.send ?? sendWithResend;
  const sendBatch = options.sendBatch ?? sendBatchWithResend;
  const framing = {
    secret: options.secret ?? env.NOTIFICATIONS_UNSUBSCRIBE_SECRET,
    origin: options.origin ?? env.BETTER_AUTH_URL,
    appName: env.appName,
  };
  const budget = options.budget ?? emailBudget();
  return {
    deadlineSeconds: 10,
    batchLimit: RESEND_BATCH_LIMIT,
    admit: () => waitForBudget(() => spendShared(budget), DRAIN_BUDGET_WAITS, budget.clock),
    pause: (ms) => pauseDrain(ms, budget),
    async send(delivery, message: NotificationMessage, recipient) {
      const email = await emailOf({ delivery, message, recipient }, framing);
      try {
        const { id } = await send(email, { idempotencyKey: delivery.id });
        return { kind: "sent", providerRef: id };
      } catch (error) {
        return outcomeOf(error);
      }
    },
    async sendBatch(outgoing) {
      const emails = await Promise.all(outgoing.map((one) => emailOf(one, framing)));
      try {
        const { ids } = await sendBatch(emails, { idempotencyKey: batchKey(outgoing) });
        return outgoing.map((_, index) => {
          const id = ids[index];
          return id
            ? { kind: "sent", providerRef: id }
            : { kind: "transient", code: "resend_batch_short" };
        });
      } catch (error) {
        const outcome = outcomeOf(error);
        return outgoing.map(() => outcome);
      }
    },
  };
}

/** No secret, so no unsubscribe token is minted for a fake recipient. */
export async function previewEmail(
  message: Pick<NotificationMessage, "title" | "body" | "link" | "type" | "locale" | "optional">,
): Promise<{ subject: string; html: string }> {
  const email = await emailOf(
    {
      delivery: { id: "preview", attempts: 0, deviceId: null },
      // Only a push reads these fields.
      message: {
        ...message,
        notificationId: "preview",
        category: "announcements",
        organizationId: null,
        privatePush: false,
      },
      recipient: { userId: "preview", email: "preview@example.invalid" },
    },
    { origin: env.BETTER_AUTH_URL, appName: env.appName },
  );
  return { subject: email.subject, html: email.html };
}
