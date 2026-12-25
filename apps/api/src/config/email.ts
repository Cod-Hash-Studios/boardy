import { DEFAULT_LOCALE, LOCALES } from "@app/types";
import IDENTITY from "@app/types/identity";
import { z } from "zod";

/** The address of `EMAIL_FROM` under the product's own name, so a renamed product signs its emails. */
const fromTheProduct = (sender: string) =>
  `${IDENTITY.name} <${/<([^>]+)>\s*$/.exec(sender)?.[1] ?? sender.trim()}>`;

/** The email channel's variables. Its two secrets stay in `modules/notifications/env.ts`. */
export const EMAIL_FIELDS = {
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("noreply@example.com").transform(fromTheProduct),
  /** Resend's sends per second, shared by every replica and every email. */
  RESEND_SENDS_PER_SECOND: z.coerce.number().int().positive().default(10),
  /** The share kept for the emails of a person's own account, which no invitation or notification spends (`modules/notifications/email.ts`). */
  RESEND_AUTH_SENDS_PER_SECOND: z.coerce.number().int().positive().default(1),
  /** Default locale for emails when nothing better is known. */
  DEFAULT_EMAIL_LOCALE: z.enum(LOCALES).default(DEFAULT_LOCALE),
};

type Parsed = {
  RESEND_API_KEY?: string;
  EMAIL_FROM: string;
  RESEND_SENDS_PER_SECOND: number;
  RESEND_AUTH_SENDS_PER_SECOND: number;
};

/** Why the rates cannot hold, or `null`. `auth`'s share must be below the whole. */
export function emailRateProblem(parsed: Parsed): string | null {
  return parsed.RESEND_AUTH_SENDS_PER_SECOND >= parsed.RESEND_SENDS_PER_SECOND
    ? "Invalid environment configuration:\n  • RESEND_AUTH_SENDS_PER_SECOND: below RESEND_SENDS_PER_SECOND, which the notifications' emails share"
    : null;
}

/** What production refuses of the email channel. */
export function productionEmailProblems(parsed: Parsed): string[] {
  const problems: string[] = [];
  if (!parsed.RESEND_API_KEY)
    problems.push(
      "RESEND_API_KEY is required in production (otherwise OTPs would be logged to stdout).",
    );
  if (parsed.EMAIL_FROM.includes("example.com"))
    problems.push(`EMAIL_FROM still points at example.com ("${parsed.EMAIL_FROM}").`);
  return problems;
}
