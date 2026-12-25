import { LIMITS, type Locale } from "@app/types";
import { emailCopy, fill, type OtpType } from "./copy";
import { EmailButton, EmailCode, EmailLayout, EmailLink, EmailParagraph } from "./layout";

interface Base {
  locale: Locale;
  appName: string;
}

export function OtpEmail({ otp, type, locale, appName }: Base & { otp: string; type: OtpType }) {
  const copy = emailCopy[locale];
  const text = copy.otp[type];
  const vars = { app: appName, otp };
  return (
    <EmailLayout
      locale={locale}
      preview={fill(text.preview, vars)}
      title={text.subject}
      footer={fill(copy.common.sentBy, vars)}
    >
      <EmailParagraph>{fill(text.instructions, vars)}</EmailParagraph>
      <EmailCode code={otp} />
      <EmailParagraph>{copy.common.expiresIn(LIMITS.signInCodeMinutes)}</EmailParagraph>
      <EmailParagraph>{copy.common.ignore}</EmailParagraph>
    </EmailLayout>
  );
}

export function InvitationEmail({
  locale,
  appName,
  url,
  inviterName,
  organizationName,
  role,
}: Base & { url: string; inviterName: string; organizationName: string; role: string }) {
  const copy = emailCopy[locale];
  const vars = { app: appName };
  return (
    <EmailLayout
      locale={locale}
      preview={copy.invitation.preview(organizationName)}
      title={copy.invitation.subject(organizationName)}
      footer={fill(copy.common.sentBy, vars)}
    >
      <EmailParagraph>
        {fill(copy.invitation.intro(inviterName, organizationName, role), vars)}
      </EmailParagraph>
      <EmailButton href={url} label={copy.invitation.button} />
      <EmailParagraph>{copy.common.expiresInDays(LIMITS.invitationHours / 24)}</EmailParagraph>
      <EmailParagraph>{copy.common.ignore}</EmailParagraph>
    </EmailLayout>
  );
}

export function ShareEmail({
  locale,
  appName,
  url,
  by,
  kind,
  name,
  access,
}: Base & {
  url: string;
  by: string;
  kind: "project" | "board";
  name: string;
  access: "view" | "comment" | "edit";
}) {
  const copy = emailCopy[locale];
  const vars = { app: appName };
  return (
    <EmailLayout
      locale={locale}
      preview={fill(copy.share.preview(name), vars)}
      title={copy.share.subject(by, kind, name)}
      footer={fill(copy.common.sentBy, vars)}
    >
      <EmailParagraph>{fill(copy.share.intro(by, kind, name, access), vars)}</EmailParagraph>
      <EmailButton href={url} label={copy.share.button(name)} />
      <EmailParagraph>{copy.common.ignore}</EmailParagraph>
    </EmailLayout>
  );
}

export function DeleteAccountEmail({
  locale,
  appName,
  url,
  onThePhone = false,
}: Base & { url: string; onThePhone?: boolean }) {
  const copy = emailCopy[locale];
  const vars = { app: appName };
  return (
    <EmailLayout
      locale={locale}
      preview={fill(copy.deleteAccount.preview, vars)}
      title={copy.deleteAccount.subject}
      footer={fill(copy.common.sentBy, vars)}
    >
      <EmailParagraph>{fill(copy.deleteAccount.intro, vars)}</EmailParagraph>
      {onThePhone ? <EmailParagraph>{copy.deleteAccount.onThePhone}</EmailParagraph> : null}
      <EmailButton href={url} label={copy.deleteAccount.button} />
      <EmailParagraph>{copy.common.expiresInHours(LIMITS.accountDeletionHours)}</EmailParagraph>
      <EmailParagraph>{copy.common.ignore}</EmailParagraph>
    </EmailLayout>
  );
}

export function AccountDeletedEmail({ locale, appName }: Base) {
  const copy = emailCopy[locale];
  const vars = { app: appName };
  return (
    <EmailLayout
      locale={locale}
      preview={fill(copy.accountDeleted.preview, vars)}
      title={copy.accountDeleted.subject}
      footer={fill(copy.common.sentBy, vars)}
    >
      <EmailParagraph>{fill(copy.accountDeleted.intro, vars)}</EmailParagraph>
    </EmailLayout>
  );
}

export function ChangeEmailConfirmation({
  locale,
  appName,
  url,
  newEmail,
}: Base & { url: string; newEmail: string }) {
  const copy = emailCopy[locale];
  const vars = { app: appName };
  return (
    <EmailLayout
      locale={locale}
      preview={copy.changeEmail.preview}
      title={copy.changeEmail.subject}
      footer={fill(copy.common.sentBy, vars)}
    >
      <EmailParagraph>{fill(copy.changeEmail.intro(newEmail), vars)}</EmailParagraph>
      <EmailButton href={url} label={copy.changeEmail.button} />
      <EmailParagraph>{copy.common.ignore}</EmailParagraph>
    </EmailLayout>
  );
}

export function VerifyNewEmail({ locale, appName, url }: Base & { url: string }) {
  const copy = emailCopy[locale];
  const vars = { app: appName };
  return (
    <EmailLayout
      locale={locale}
      preview={copy.verifyNewEmail.preview}
      title={copy.verifyNewEmail.subject}
      footer={fill(copy.common.sentBy, vars)}
    >
      <EmailParagraph>{fill(copy.verifyNewEmail.intro, vars)}</EmailParagraph>
      <EmailButton href={url} label={copy.verifyNewEmail.button} />
      <EmailParagraph>{copy.common.ignore}</EmailParagraph>
    </EmailLayout>
  );
}

export function NotificationEmail({
  locale,
  appName,
  title,
  body,
  url,
  preferencesUrl,
  unsubscribeUrl,
}: Base & {
  title: string;
  body: string;
  url: string;
  preferencesUrl: string;
  unsubscribeUrl: string | null;
}) {
  const copy = emailCopy[locale];
  const vars = { app: appName };
  return (
    <EmailLayout
      locale={locale}
      preview={body}
      title={title}
      footer={fill(copy.common.sentBy, vars)}
    >
      <EmailParagraph>{body}</EmailParagraph>
      <EmailButton href={url} label={fill(copy.notification.open, vars)} />
      <EmailLink href={preferencesUrl} label={copy.notification.preferences} />
      {unsubscribeUrl ? (
        <EmailLink href={unsubscribeUrl} label={copy.notification.unsubscribe} />
      ) : null}
    </EmailLayout>
  );
}
