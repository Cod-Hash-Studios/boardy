import type { Locale } from "@app/types";
import type {
  NotificationCategory,
  NotificationChannel,
} from "@app/types/modules/notifications/enums";
import type { RenderedNotification } from "./mappers";

/** A union, so a sender cannot declare a longer wait than the drain's lease allows. */
export type SendDeadlineSeconds = 1 | 2 | 3 | 5 | 10 | 15;

export type SendOutcome =
  | { kind: "sent"; providerRef?: string }
  /**
   * `unanswered` means no verdict (timeout, network, 5xx), so the provider
   * may have taken the send. `throttled` is a 429: nothing was taken, so the
   * attempt is not counted.
   */
  | {
      kind: "transient";
      code: string;
      retryAfterMs?: number;
      unanswered?: true;
      throttled?: true;
    }
  /** `alarm` names a deployment fault, such as a refused key, reported once per drain run. */
  | { kind: "failed"; code: string; alarm?: string };

export interface Recipient {
  userId: string;
  email: string;
}

export interface NotificationMessage extends RenderedNotification {
  type: string;
  locale: Locale;
  /** When true, an email says how to turn it off. */
  optional: boolean;
  /** Also a push's collapse key. */
  notificationId: string;
  /** Also a push's Android channel. */
  category: NotificationCategory;
  organizationId: string | null;
  /** The push shows a generic line instead of the words. */
  privatePush: boolean;
}

export interface Outgoing {
  delivery: { id: string; attempts: number; deviceId: string | null };
  message: NotificationMessage;
  recipient: Recipient;
}

export interface ChannelSender {
  deadlineSeconds: SendDeadlineSeconds;
  /** Spends one request of the provider's budget, `false` at its cap. Absent means unbounded. */
  admit?(): Promise<boolean>;
  /** After a 429, so every drain on every replica waits too. */
  pause?(ms: number): Promise<void>;
  send(
    delivery: Outgoing["delivery"],
    message: NotificationMessage,
    recipient: Recipient,
  ): Promise<SendOutcome>;
  /** Answers one outcome per delivery, in order. */
  sendBatch?(outgoing: readonly Outgoing[]): Promise<SendOutcome[]>;
  batchLimit?: number;
  /** For a provider that takes parallel sends. Absent means one at a time. */
  concurrent?: { claim: number; atOnce: number };
}

export type ChannelSenders = Partial<Record<Exclude<NotificationChannel, "in_app">, ChannelSender>>;
