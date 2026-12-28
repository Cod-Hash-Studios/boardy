import { type Locale, localePrefix } from "@app/types";
import { SECOND } from "@app/utils/time";
// `createElement`, not `Component(props)`: a component called as a function
// breaks as soon as its template uses a hook.
import { createElement, type ReactElement } from "react";
import { render } from "react-email";
import { refuseInsideTransaction } from "../../common/transaction-scope";
import { env } from "../../config/env";
import {
  EmailRefused,
  resendConfigured,
  sendWithResend,
  skippedForNoMail,
} from "../../integrations/resend/client";
import {
  type EmailBudget,
  emailBudget,
  SYSTEM_CLOCK,
  spendForAccountEmail,
  spendShared,
  waitForBudget,
} from "./budget";
import { emailCopy, type OtpType } from "./copy";
import {
  AccountDeletedEmail,
  ChangeEmailConfirmation,
  DeleteAccountEmail,
  InvitationEmail,
  OtpEmail,
  ShareEmail,
  VerifyNewEmail,
} from "./templates";

/*
 * One function per message, so callers never touch subjects or templates.
 * Without RESEND_API_KEY the message, codes and links included, is logged so
 * the flow works locally. Production refuses to run that way. A recipient whose
 * domain receives no mail (the demo people's `@example.com`) is answered the
 * same way, before the sending budget is spent.
 */

const OTP_TYPES: readonly OtpType[] = ["sign-in", "email-verification", "forget-password"];

interface SendEmailInput {
  to: string;
  subject: string;
  element: ReactElement;
  /** A code or link logged in dev so the flow can continue. */
  devHint?: string;
}

/**
 * The share of Resend's budget a send spends (`./budget.ts`).
 * - `account`: an email of an auth flow the person started on their own account, which the
 *   credential budgets already limit per account and address: the sign-in code
 *   (`sendOtpEmail`), the deletion link and its notice (`sendDeleteAccountEmail`,
 *   `sendAccountDeletedEmail`), the address change's confirmation and its new address's
 *   verification (`sendChangeEmailConfirmation`, `sendVerifyNewEmail`). It takes the reserved
 *   share first and goes anyway once its waits are spent: such an email is never dropped for the budget.
 * - `shared`: an email someone sends toward another person, the invitation
 *   (`sendInvitationEmail`); the notifications' drain spends the same share
 *   (`./email-channel.ts`). It waits for the shared share alone and is refused once its waits
 *   are spent, so no flood of them takes an account email's room at Resend.
 */
type EmailShare = "account" | "shared";

/** The seconds a send waits for its share at the cap. */
const BUDGET_WAITS = 10;

class EmailBudgetSpent extends Error {
  constructor() {
    super(`Resend's shared budget stayed spent for ${BUDGET_WAITS} seconds`);
  }
}

/**
 * Refused inside a transaction, even without a key, so tests see what
 * production would. Such an email could leave for a change that rolls back.
 * Call it from `afterCommit()` or a job.
 */
async function sendEmail(
  { to, subject, element, devHint }: SendEmailInput,
  share: EmailShare,
  budget: EmailBudget = emailBudget(),
): Promise<void> {
  refuseInsideTransaction("An email");
  const devLine = () =>
    // biome-ignore lint/suspicious/noConsole: the dev mailbox, refused in production, shows the code or link the logger's redaction would hide.
    console.log(`[email:dev] to=${to} subject="${subject}"${devHint ? ` ${devHint}` : ""}`);
  if (!resendConfigured()) {
    if (env.isProduction) throw new Error("RESEND_API_KEY is missing in production.");
    devLine();
    return;
  }
  // A person who typed such an address gets no code, as from a bounce, and no fault is reported.
  if (skippedForNoMail([to])) {
    if (!env.isProduction) devLine();
    return;
  }
  const clock = budget.clock ?? SYSTEM_CLOCK;
  const html = await render(element);
  const started = clock.now();
  if (share === "account") {
    await waitForBudget(() => spendForAccountEmail(budget), BUDGET_WAITS, clock);
  } else if (!(await waitForBudget(() => spendShared(budget), BUDGET_WAITS, clock))) {
    throw new EmailBudgetSpent();
  }
  try {
    await sendWithResend({ to, subject, html });
  } catch (error) {
    // On Resend's 429, one more try after its Retry-After, within the same wait bound.
    const waited = clock.now() - started;
    if (
      !(error instanceof EmailRefused) ||
      error.status !== 429 ||
      waited + (error.retryAfterMs ?? SECOND) > BUDGET_WAITS * SECOND
    )
      throw error;
    await clock.sleep(error.retryAfterMs ?? SECOND);
    await sendWithResend({ to, subject, html });
  }
}

const base = (locale: Locale) => ({ locale, appName: env.appName });

export async function sendOtpEmail(
  input: {
    email: string;
    otp: string;
    type: string;
    locale: Locale;
  },
  budget?: EmailBudget,
) {
  const type: OtpType = (OTP_TYPES as readonly string[]).includes(input.type)
    ? (input.type as OtpType)
    : "sign-in";
  await sendEmail(
    {
      to: input.email,
      subject: emailCopy[input.locale].otp[type].subject,
      element: createElement(OtpEmail, { ...base(input.locale), otp: input.otp, type }),
      devHint: `code=${input.otp} type=${type}`,
    },
    "account",
    budget,
  );
}

/**
 * Resolved, not concatenated, so a trailing slash on the origin cannot produce `//invitations/…`. The
 * default locale's page carries no prefix, as the web's routing writes it.
 */
export function invitationUrl(publicUrl: string, locale: Locale, invitationId: string): string {
  return new URL(`${localePrefix(locale)}/invitations/${invitationId}`, publicUrl).toString();
}

export async function sendInvitationEmail(
  input: {
    to: string;
    invitationId: string;
    inviterName: string;
    organizationName: string;
    role: string;
    locale: Locale;
  },
  budget?: EmailBudget,
) {
  const url = invitationUrl(env.BETTER_AUTH_URL, input.locale, input.invitationId);
  await sendEmail(
    {
      to: input.to,
      subject: emailCopy[input.locale].invitation.subject(input.organizationName),
      element: createElement(InvitationEmail, { ...base(input.locale), url, ...input }),
      devHint: `url=${url}`,
    },
    "shared",
    budget,
  );
}

/**
 * A project or a board shared (SHR-01). Its link is the waiting invitation's while the address is no
 * member, so the sign-in resolves the address from it (AUTH-09), else the target itself.
 */
export async function sendShareEmail(
  input: {
    to: string;
    by: string;
    kind: "project" | "board";
    name: string;
    access: "view" | "comment" | "edit";
    target: { kind: "project" | "board"; id: string } | { invitationId: string };
    locale: Locale;
  },
  budget?: EmailBudget,
) {
  const url =
    "invitationId" in input.target
      ? invitationUrl(env.BETTER_AUTH_URL, input.locale, input.target.invitationId)
      : new URL(
          `/${input.locale}/${input.target.kind === "project" ? "projects" : "boards"}/${input.target.id}`,
          env.BETTER_AUTH_URL,
        ).toString();
  await sendEmail(
    {
      to: input.to,
      subject: emailCopy[input.locale].share.subject(input.by, input.kind, input.name),
      element: createElement(ShareEmail, { ...base(input.locale), url, ...input }),
      devHint: `url=${url}`,
    },
    "shared",
    budget,
  );
}

export async function sendDeleteAccountEmail(
  input: {
    to: string;
    url: string;
    locale: Locale;
    /** Asked from the app, so the mail says to open it on the phone. */
    onThePhone?: boolean;
  },
  budget?: EmailBudget,
) {
  await sendEmail(
    {
      to: input.to,
      subject: emailCopy[input.locale].deleteAccount.subject,
      element: createElement(DeleteAccountEmail, {
        ...base(input.locale),
        url: input.url,
        onThePhone: input.onThePhone ?? false,
      }),
      devHint: `url=${input.url}`,
    },
    "account",
    budget,
  );
}

export async function sendAccountDeletedEmail(
  input: { to: string; locale: Locale },
  budget?: EmailBudget,
) {
  await sendEmail(
    {
      to: input.to,
      subject: emailCopy[input.locale].accountDeleted.subject,
      element: createElement(AccountDeletedEmail, base(input.locale)),
    },
    "account",
    budget,
  );
}

export async function sendChangeEmailConfirmation(
  input: {
    to: string;
    newEmail: string;
    url: string;
    locale: Locale;
  },
  budget?: EmailBudget,
) {
  await sendEmail(
    {
      to: input.to,
      subject: emailCopy[input.locale].changeEmail.subject,
      element: createElement(ChangeEmailConfirmation, {
        ...base(input.locale),
        url: input.url,
        newEmail: input.newEmail,
      }),
      devHint: `url=${input.url}`,
    },
    "account",
    budget,
  );
}

export async function sendVerifyNewEmail(
  input: { to: string; url: string; locale: Locale },
  budget?: EmailBudget,
) {
  await sendEmail(
    {
      to: input.to,
      subject: emailCopy[input.locale].verifyNewEmail.subject,
      element: createElement(VerifyNewEmail, { ...base(input.locale), url: input.url }),
      devHint: `url=${input.url}`,
    },
    "account",
    budget,
  );
}
