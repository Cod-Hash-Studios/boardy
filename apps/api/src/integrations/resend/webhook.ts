import { z } from "zod";
import { verifyStandardWebhook } from "../../common/signatures";
import { env } from "../../config/env";

/**
 * Resend's webhook, signed through Svix in the Standard Webhooks scheme. Nothing in the body is
 * trusted before its signature holds. Opens and clicks are not tracked, so they are acknowledged.
 */

const HANDLED = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
  // An address on Resend's suppression list: accepted, never delivered.
  "email.suppressed": "suppressed",
} as const;

export type ResendEventKind = (typeof HANDLED)[keyof typeof HANDLED];

const envelopeSchema = z.object({
  type: z.string().min(1),
  /** By Resend's clock. The 503's window reads it. */
  created_at: z.iso.datetime({ offset: true }).optional().catch(undefined),
  data: z
    .object({
      email_id: z.string().min(1),
      to: z.array(z.string()).optional(),
      bounce: z.object({ type: z.string() }).loose().optional(),
    })
    .loose()
    .optional(),
});

export type ResendEvent =
  | {
      id: string;
      kind: ResendEventKind;
      emailId: string;
      /** A `Permanent` bounce or a suppression. A `Transient` bounce, such as a full mailbox, may pass later. */
      permanent: boolean;
      /** The address a permanent bounce stops. */
      bounced: string | undefined;
      /** By Resend's clock. */
      createdAt: Date | null;
    }
  | { id: string; kind: "unhandled"; sent: string };

export type ResendCallback =
  | { kind: "unsigned" }
  | { kind: "malformed" }
  | { kind: "event"; event: ResendEvent };

/** How far Resend's clock may stand from ours, either side. */
export const RESEND_CLOCK_SKEW_SECONDS = 60;

/** Unset, the route is not served. */
export function resendWebhookConfigured(): boolean {
  return Boolean(env.RESEND_WEBHOOK_SECRET);
}

export function readResendCallback(
  body: string,
  headers: Headers,
  options: { secret?: string; now?: number } = {},
): ResendCallback {
  const secret = options.secret ?? env.RESEND_WEBHOOK_SECRET;
  const id = secret ? verifyStandardWebhook(secret, body, headers, options.now, "svix") : null;
  if (!id) return { kind: "unsigned" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { kind: "malformed" };
  }
  const envelope = envelopeSchema.safeParse(parsed);
  if (!envelope.success) return { kind: "malformed" };
  const { type, data, created_at } = envelope.data;
  if (!Object.hasOwn(HANDLED, type))
    return { kind: "event", event: { id, kind: "unhandled", sent: type } };
  if (!data) return { kind: "malformed" };
  const kind = HANDLED[type as keyof typeof HANDLED];
  // Resend will not send to a suppressed address again, as after a permanent bounce.
  const permanent =
    (kind === "bounced" && data.bounce?.type === "Permanent") || kind === "suppressed";
  const bounced = data.to?.[0]?.toLowerCase();
  const createdAt = created_at ? new Date(created_at) : null;
  return {
    kind: "event",
    event: { id, kind, emailId: data.email_id, permanent, bounced, createdAt },
  };
}
