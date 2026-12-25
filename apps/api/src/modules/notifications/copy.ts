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
  fr: {
    common: {
      ignore: "Si tu n'es pas à l'origine de cette demande, ignore simplement cet email.",
      expiresIn: (m) => `Ce code expire dans ${m} minutes.`,
      expiresInHours: (h) => `Ce lien expire dans ${h} heures.`,
      expiresInDays: (d) => `Ce lien expire dans ${d} jours.`,
      sentBy: "Envoyé par {app}",
    },
    otp: {
      "sign-in": {
        subject: "Ton code de connexion",
        preview: "Ton code : {otp}",
        instructions: "Saisis ce code pour te connecter à {app}.",
      },
      "email-verification": {
        subject: "Vérifie ton adresse email",
        preview: "Ton code : {otp}",
        instructions: "Saisis ce code pour confirmer ton adresse.",
      },
      "forget-password": {
        subject: "Réinitialise ton mot de passe",
        preview: "Ton code : {otp}",
        instructions: "Saisis ce code pour continuer.",
      },
    },
    share: {
      subject: (by, kind, name) =>
        `${by} t'a partagé ${kind === "project" ? "le dossier" : "le tableau"} ${name}`,
      preview: (name) => `Ouvre ${name} sur {app}`,
      intro: (by, kind, name, access) =>
        `${by} t'a partagé ${kind === "project" ? "le dossier" : "le tableau"} ${name} sur {app} : tu peux ${{ view: "le regarder", comment: "le commenter", edit: "le modifier" }[access]}.`,
      button: (name) => `Ouvrir ${name}`,
    },
    invitation: {
      subject: (org) => `Invitation à rejoindre ${org}`,
      preview: (org) => `Tu es invité·e à rejoindre ${org}`,
      intro: (inviter, org, role) =>
        `${inviter} t'invite à rejoindre l'organisation ${org} sur {app} en tant que ${role}.`,
      button: "Accepter l'invitation",
    },
    deleteAccount: {
      subject: "Confirme la suppression de ton compte",
      preview: "Confirme la suppression de ton compte {app}",
      intro:
        "Tu as demandé la suppression de ton compte {app}. Cette action est irréversible : toutes tes données seront effacées.",
      button: "Supprimer définitivement mon compte",
      onThePhone:
        "Ouvre cet e-mail sur le téléphone où tu es connecté à l'app : c'est elle qui termine la suppression.",
    },
    accountDeleted: {
      subject: "Ton compte a été supprimé",
      preview: "Ton compte {app} a été supprimé",
      intro:
        "Ton compte {app} et l'ensemble de ses données ont été supprimés. Si tu n'es pas à l'origine de cette action, contacte-nous immédiatement.",
    },
    changeEmail: {
      subject: "Confirme ton changement d'adresse email",
      preview: "Confirme ta nouvelle adresse email",
      intro: (newEmail) =>
        `Tu as demandé à remplacer l'adresse de ton compte {app} par ${newEmail}. Confirme pour recevoir un lien de vérification sur la nouvelle adresse.`,
      button: "Confirmer le changement",
    },
    verifyNewEmail: {
      subject: "Vérifie ta nouvelle adresse email",
      preview: "Vérifie ta nouvelle adresse email",
      intro: "Confirme que cette adresse t'appartient pour l'associer à ton compte {app}.",
      button: "Vérifier mon adresse",
    },
    notification: {
      open: "Ouvrir dans {app}",
      preferences: "Choisir les notifications que tu reçois",
      unsubscribe: "Ne plus recevoir ces emails",
    },
  },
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
