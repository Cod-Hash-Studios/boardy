import { createHmac } from "node:crypto";
import { sameInConstantTime } from "@app/utils/secrets";
import { MINUTE, secondsOf } from "@app/utils/time";
import { env } from "../config/env";

/**
 * The one home of MACs and the Standard Webhooks scheme. `createHmac` and
 * `timingSafeEqual` are refused elsewhere, so no MAC is compared with `===`,
 * which leaks timing.
 */

export function mac(key: string | Uint8Array, content: string): Buffer {
  return createHmac("sha256", key).update(content).digest();
}

/**
 * The secrets our own MACs are keyed with, the one that signs first: `BETTER_AUTH_SECRETS`' first
 * entry, else `BETTER_AUTH_SECRET`. The others still check what they signed before a rotation.
 */
export function signingSecrets(
  source: { BETTER_AUTH_SECRET: string; betterAuthSecrets?: readonly { value: string }[] } = env,
): string[] {
  return [
    ...(source.betterAuthSecrets ?? []).map((secret) => secret.value),
    source.BETTER_AUTH_SECRET,
  ];
}

/** The secret a new MAC is keyed with: the rotation's current one. */
export function signingSecret(): string {
  return signingSecrets()[0] ?? env.BETTER_AUTH_SECRET;
}

/** How far a Standard Webhooks timestamp may stray from our clock, so an old replay is refused. */
export const STANDARD_WEBHOOK_TOLERANCE_SECONDS = secondsOf(5 * MINUTE);

/** The prefix Standard Webhooks marks a secret with, before its base64 key. */
export const STANDARD_WEBHOOK_PREFIX = "whsec_";

/**
 * The key is the base64 decode of what follows `whsec_`, never the secret's
 * text. An unprefixed secret is decoded too, as the reference libraries do.
 */
export function standardWebhookKey(secret: string): Buffer {
  const encoded = secret.startsWith(STANDARD_WEBHOOK_PREFIX)
    ? secret.slice(STANDARD_WEBHOOK_PREFIX.length)
    : secret;
  return Buffer.from(encoded, "base64");
}

/** What Standard Webhooks signs. `timestamp` is in seconds. */
export interface StandardWebhook {
  id: string;
  timestamp: number;
  body: string;
}

/** The `webhook-signature` value, `v1,<base64 HMAC-SHA256>`. */
export function signStandardWebhook(secret: string, webhook: StandardWebhook): string {
  const content = `${webhook.id}.${webhook.timestamp}.${webhook.body}`;
  return `v1,${mac(standardWebhookKey(secret), content).toString("base64")}`;
}

/**
 * Verifies a Standard Webhooks callback and returns its event id, or `null`.
 * Trust nothing in the body before it passes. Svix, which signs Resend's,
 * names the same headers `svix-*`, hence `prefix`.
 */
export function verifyStandardWebhook(
  secret: string,
  body: string,
  headers: Headers,
  now: number = Date.now(),
  prefix: "webhook" | "svix" = "webhook",
): string | null {
  const id = headers.get(`${prefix}-id`);
  const timestamp = headers.get(`${prefix}-timestamp`);
  const signatures = headers.get(`${prefix}-signature`);
  if (!id || !timestamp || !signatures || !/^\d+$/.test(timestamp)) return null;
  if (Math.abs(secondsOf(now) - Number(timestamp)) > STANDARD_WEBHOOK_TOLERANCE_SECONDS)
    return null;
  const expected = mac(standardWebhookKey(secret), `${id}.${timestamp}.${body}`);
  const signed = signatures.split(" ").some((entry) => {
    const [version, value] = entry.split(",");
    return (
      version === "v1" &&
      Boolean(value) &&
      sameInConstantTime(Buffer.from(value ?? "", "base64"), expected)
    );
  });
  return signed ? id : null;
}
