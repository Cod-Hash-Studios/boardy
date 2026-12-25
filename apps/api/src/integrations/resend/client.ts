import { mailDomainOf, reservedMailDomain } from "@app/utils/mail-domains";
import { SECOND } from "@app/utils/time";
import {
  type CreateBatchOptions,
  type CreateBatchRequestOptions,
  type CreateEmailRequestOptions,
  Resend,
} from "resend";
import { attemptSignal } from "../../common/job-context";
import { log } from "../../common/logger";
import { deadline, UnansweredError } from "../../common/outbound";
import { env } from "../../config/env";

/** The only importer of Resend's SDK, so changing provider rewrites this file, not its callers. */

/** The OTP sign-in and invitation requests wait on a send, so a silent provider must not hold them open. */
export const SEND_TIMEOUT_MS = 10_000;

export const RESEND_BATCH_LIMIT = 100;

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  /** The person a message is from, when not `EMAIL_FROM`. */
  replyTo?: string;
  /** For example `List-Unsubscribe` and its one-click partner. */
  headers?: Record<string, string>;
}

export interface SendOptions {
  /** A send repeated under one key within a day is sent once. */
  idempotencyKey?: string;
}

/** `status` is `null` for no answer. A 429, a 5xx and no answer are `transient`. */
export class EmailRefused extends Error {
  readonly status: number | null;
  readonly code: string;
  readonly retryAfterMs: number | undefined;
  readonly transient: boolean;

  constructor(
    reason: string,
    detail: { status: number | null; code: string; retryAfterMs?: number; transient?: boolean },
    cause: unknown,
  ) {
    super(`Email delivery failed: ${reason}`, { cause });
    this.name = "EmailRefused";
    this.status = detail.status;
    this.code = detail.code;
    this.retryAfterMs = detail.retryAfterMs;
    this.transient =
      detail.transient ?? (detail.status === null || detail.status === 429 || detail.status >= 500);
  }
}

/** The code of a send refused before the vendor: its recipient's domain receives no mail. */
export const RECEIVES_NO_MAIL = "receives_no_mail";

/** Resend accepts a message to a reserved domain and bounces it, which lowers the sending domain's reputation. */
export function receivesNoMail(to: string): boolean {
  return reservedMailDomain(to) !== null;
}

/** Logs the skip at info with the domain alone, never the address. */
export function skippedForNoMail(recipients: readonly string[]): boolean {
  const reserved = recipients.find(receivesNoMail);
  if (reserved === undefined) return false;
  log.info("email skipped: the recipient's domain receives no mail", {
    domain: mailDomainOf(reserved),
  });
  return true;
}

/** A `Retry-After` given as a date reads as none. */
function retryAfterOf(headers: Record<string, string> | null): number | undefined {
  const value = headers?.["retry-after"];
  return value && /^\d+$/.test(value) ? Number(value) * SECOND : undefined;
}

interface SenderOptions {
  apiKey: string | undefined;
  from: string;
  timeoutMs: number;
  baseUrl?: string;
}

type Answer<T> = {
  data: T | null;
  error: { message: string; name?: string; statusCode?: number | null } | null;
  headers: Record<string, string> | null;
};

/**
 * The SDK takes no custom `fetch`, so it gets a `deadline()`'s signal instead. It answers every
 * unanswered request with the same error, so only the deadline says whether it timed out.
 */
async function within<T>(
  options: SenderOptions,
  recipients: readonly string[],
  request: (signal: AbortSignal) => Promise<Answer<T>>,
): Promise<T> {
  // A batch holding one such recipient is refused whole: the drain then sends its rows alone.
  if (skippedForNoMail(recipients)) {
    throw new EmailRefused(
      "the recipient's domain receives no mail",
      { status: null, code: RECEIVES_NO_MAIL, transient: false },
      null,
    );
  }
  const domain = mailDomainOf(recipients[0] ?? "");
  // A job attempt given up on stops waiting on the provider too.
  const bound = deadline(options.timeoutMs, attemptSignal());
  const { data, error, headers } = await request(bound.signal).finally(bound.clear);
  if (!error && data) return data;
  const timedOut = bound.stoppedBy() === "timeout";
  const reason = timedOut ? "the provider did not answer in time" : (error?.message ?? "no answer");
  // Only the domain: the address is personal data, and the subject may carry a name.
  log.error("email send failed", { domain, error: reason });
  const status = timedOut ? null : (error?.statusCode ?? null);
  throw new EmailRefused(
    reason,
    { status, code: `resend_${error?.name ?? "no_answer"}`, retryAfterMs: retryAfterOf(headers) },
    timedOut ? new UnansweredError("timeout", error) : error,
  );
}

export function createResendSender(
  options: SenderOptions,
): (message: EmailMessage, sendOptions?: SendOptions) => Promise<{ id: string }> {
  const client = new Resend(options.apiKey, options.baseUrl ? { baseUrl: options.baseUrl } : {});
  return (message, sendOptions = {}) =>
    within(options, [message.to], (signal) => {
      const request: CreateEmailRequestOptions = { signal, ...sendOptions };
      return client.emails.send({ from: options.from, ...message }, request);
    });
}

/** Answers each message's id, in order. */
export function createResendBatchSender(
  options: SenderOptions,
): (messages: readonly EmailMessage[], sendOptions?: SendOptions) => Promise<{ ids: string[] }> {
  const client = new Resend(options.apiKey, options.baseUrl ? { baseUrl: options.baseUrl } : {});
  return async (messages, sendOptions = {}) => {
    if (messages.length === 0 || messages.length > RESEND_BATCH_LIMIT)
      throw new Error(`A batch holds 1 to ${RESEND_BATCH_LIMIT} messages, not ${messages.length}`);
    const payload: CreateBatchOptions = messages.map((message) => ({
      from: options.from,
      ...message,
    }));
    const recipients = messages.map((message) => message.to);
    const answer = await within(options, recipients, (signal) => {
      const request: CreateBatchRequestOptions = { signal, ...sendOptions };
      return client.batch.send(payload, request);
    });
    return { ids: answer.data.map((sent) => sent.id) };
  };
}

let send: ReturnType<typeof createResendSender> | null = null;
let sendBatch: ReturnType<typeof createResendBatchSender> | null = null;

const configured = (): SenderOptions => ({
  apiKey: env.RESEND_API_KEY,
  from: env.EMAIL_FROM,
  timeoutMs: SEND_TIMEOUT_MS,
});

/** Without a key, callers log the message instead of sending it. */
export function resendConfigured(): boolean {
  return Boolean(env.RESEND_API_KEY);
}

/** Throws `EmailRefused` when Resend refuses or misses `SEND_TIMEOUT_MS`. */
export async function sendWithResend(
  message: EmailMessage,
  options: SendOptions = {},
): Promise<{ id: string }> {
  send ??= createResendSender(configured());
  return send(message, options);
}

export async function sendBatchWithResend(
  messages: readonly EmailMessage[],
  options: SendOptions = {},
): Promise<{ ids: string[] }> {
  sendBatch ??= createResendBatchSender(configured());
  return sendBatch(messages, options);
}
