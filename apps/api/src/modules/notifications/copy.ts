import type { Locale } from "@app/types";

/** Keep sentences short: email clients truncate previews around 90 characters. */

export type OtpType = "sign-in" | "email-verification" | "forget-password";

export interface EmailCopy {
  common: {
    ignore: string;
    expiresIn: (minutes: number) => string;
    expiresInHours: (hours: number) => string;
    expiresInDays: (days: number) => string;
    sentBy: string;
  };
  otp: Record<OtpType, { subject: string; preview: string; instructions: string }>;
  invitation: {
    subject: (org: string) => string;
    preview: (org: string) => string;
    intro: (inviter: string, org: string, role: string) => string;
    button: string;
  };
  /** A project or a board shared (SHR-01): a guest's door, or a member's word that it was. */
  share: {
    subject: (by: string, kind: "project" | "board", name: string) => string;
    preview: (name: string) => string;
    intro: (
      by: string,
      kind: "project" | "board",
      name: string,
      access: "view" | "comment" | "edit",
    ) => string;
    button: (name: string) => string;
  };
  deleteAccount: {
    subject: string;
    preview: string;
    intro: string;
    button: string;
    onThePhone: string;
  };
  accountDeleted: {
    subject: string;
    preview: string;
    intro: string;
  };
  changeEmail: {
    subject: string;
    preview: string;
    intro: (newEmail: string) => string;
    button: string;
  };
  verifyNewEmail: {
    subject: string;
    preview: string;
    intro: string;
    button: string;
  };
  /** The frame around a notification's own words. */
  notification: {
    open: string;
    preferences: string;
    unsubscribe: string;
  };
}

export const emailCopy: Record<Locale, EmailCopy> = {
  en: {
    common: {
      ignore: "If you didn't request this, you can safely ignore this email.",
      expiresIn: (m) => `This code expires in ${m} minutes.`,
      expiresInHours: (h) => `This link expires in ${h} hours.`,
      expiresInDays: (d) => `This link expires in ${d} days.`,
      sentBy: "Sent by {app}",
    },
    otp: {
      "sign-in": {
        subject: "Your sign-in code",
        preview: "Your code: {otp}",
        instructions: "Enter this code to sign in to {app}.",
      },
      "email-verification": {
        subject: "Verify your email",
        preview: "Your code: {otp}",
        instructions: "Enter this code to confirm your address.",
      },
      "forget-password": {
        subject: "Reset your password",
        preview: "Your code: {otp}",
        instructions: "Enter this code to continue.",
      },
    },
    share: {
      subject: (by, kind, name) => `${by} shared the ${kind} ${name} with you`,
      preview: (name) => `Open ${name} on {app}`,
      intro: (by, kind, name, access) =>
        `${by} shared the ${kind} ${name} with you on {app}: you can ${{ view: "view", comment: "comment on", edit: "edit" }[access]} it.`,
      button: (name) => `Open ${name}`,
    },
    invitation: {
      subject: (org) => `Invitation to join ${org}`,
      preview: (org) => `You have been invited to join ${org}`,
      intro: (inviter, org, role) =>
        `${inviter} invited you to join the ${org} organization on {app} as ${role}.`,
      button: "Accept invitation",
    },
    deleteAccount: {
      subject: "Confirm your account deletion",
      preview: "Confirm the deletion of your {app} account",
      intro:
        "You asked to delete your {app} account. This cannot be undone: all your data will be erased.",
      button: "Permanently delete my account",
      onThePhone:
        "Open this e-mail on the phone where you are signed in to the app: the app finishes the deletion.",
    },
    accountDeleted: {
      subject: "Your account has been deleted",
      preview: "Your {app} account has been deleted",
      intro:
        "Your {app} account and all of its data have been deleted. If you did not request this, contact us immediately.",
    },
    changeEmail: {
      subject: "Confirm your email change",
      preview: "Confirm your new email address",
      intro: (newEmail) =>
        `You asked to replace the address of your {app} account with ${newEmail}. Confirm to receive a verification link at the new address.`,
      button: "Confirm the change",
    },
    verifyNewEmail: {
      subject: "Verify your new email address",
      preview: "Verify your new email address",
      intro: "Confirm this address is yours to attach it to your {app} account.",
      button: "Verify my address",
    },
    notification: {
      open: "Open in {app}",
      preferences: "Choose the notifications you receive",
      unsubscribe: "Stop these emails",
    },
  },
};

export function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => vars[key] ?? match);
}
