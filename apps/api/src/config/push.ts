import { allOrNone } from "@app/utils/env-group";
import { z } from "zod";

/**
 * A private key as an operator pastes it: a PEM with escaped newlines or
 * CRLF, or the account's whole JSON file. `null` for anything not PKCS #8 PEM.
 */
export function privateKeyOf(value: string): string | null {
  let text = value.trim();
  if (text.startsWith("{")) {
    try {
      const key = (JSON.parse(text) as { private_key?: unknown }).private_key;
      text = typeof key === "string" ? key : "";
    } catch {
      return null;
    }
  }
  const pem = text.replaceAll("\\n", "\n").replaceAll("\r", "").trim();
  return /^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----$/.test(pem)
    ? `${pem}\n`
    : null;
}

export const FCM_VARIABLES = {
  /** FCM's service account, all three or none. Unset, push is off and deliveries skip as `unconfigured`. */
  FCM_PROJECT_ID: z.string().trim().min(1).optional(),
  FCM_CLIENT_EMAIL: z.string().trim().min(1).optional(),
  FCM_PRIVATE_KEY: z
    .string()
    .optional()
    .transform((value, context) => {
      if (value === undefined || value.trim() === "") return undefined;
      const key = privateKeyOf(value);
      if (key) return key;
      context.addIssue({ code: "custom", message: "FCM_PRIVATE_KEY is no PKCS #8 key in PEM" });
      return z.NEVER;
    }),
};

export interface FcmAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/** The account, or `null`. Only some variables set is a problem. */
export function fcmAccountOf(
  parsed: { FCM_PROJECT_ID?: string; FCM_CLIENT_EMAIL?: string; FCM_PRIVATE_KEY?: string },
  problems: string[],
): FcmAccount | null {
  if (!allOrNone(parsed, ["FCM_PROJECT_ID", "FCM_CLIENT_EMAIL", "FCM_PRIVATE_KEY"], problems))
    return null;
  return {
    projectId: parsed.FCM_PROJECT_ID,
    clientEmail: parsed.FCM_CLIENT_EMAIL,
    privateKey: parsed.FCM_PRIVATE_KEY,
  };
}

export const FCM_WEB_VARIABLES = {
  /**
   * The web's Firebase app, in FCM's project: the console's public values
   * and the VAPID key, all or none. They are public, served by
   * `GET /api/v1/config`. Unset, the web offers no push.
   */
  FCM_WEB_API_KEY: z.string().trim().min(1).optional(),
  FCM_WEB_PROJECT_ID: z.string().trim().min(1).optional(),
  FCM_WEB_MESSAGING_SENDER_ID: z.string().trim().min(1).optional(),
  FCM_WEB_APP_ID: z.string().trim().min(1).optional(),
  FCM_WEB_VAPID_KEY: z.string().trim().min(1).optional(),
};

/** What a browser needs to register with FCM. */
export interface WebPushConfig {
  apiKey: string;
  projectId: string;
  messagingSenderId: string;
  appId: string;
  vapidKey: string;
}

/** The web's Firebase app, or `null` without FCM's account. Only some variables set is a problem. */
export function webPushOf(
  parsed: {
    FCM_WEB_API_KEY?: string;
    FCM_WEB_PROJECT_ID?: string;
    FCM_WEB_MESSAGING_SENDER_ID?: string;
    FCM_WEB_APP_ID?: string;
    FCM_WEB_VAPID_KEY?: string;
  },
  account: FcmAccount | null,
  problems: string[],
): WebPushConfig | null {
  const keys = [
    "FCM_WEB_API_KEY",
    "FCM_WEB_PROJECT_ID",
    "FCM_WEB_MESSAGING_SENDER_ID",
    "FCM_WEB_APP_ID",
    "FCM_WEB_VAPID_KEY",
  ] as const;
  if (!allOrNone(parsed, keys, problems)) return null;
  const values = {
    apiKey: parsed.FCM_WEB_API_KEY,
    projectId: parsed.FCM_WEB_PROJECT_ID,
    messagingSenderId: parsed.FCM_WEB_MESSAGING_SENDER_ID,
    appId: parsed.FCM_WEB_APP_ID,
    vapidKey: parsed.FCM_WEB_VAPID_KEY,
  };
  // A browser registered with another project than the sender's would be
  // answered SENDER_ID_MISMATCH at every send, its device deleted.
  if (account && account.projectId !== values.projectId)
    problems.push("FCM_WEB_PROJECT_ID names another project than FCM_PROJECT_ID.");
  // No sender, no browser registration: it would reach Google for pushes never sent.
  return account ? values : null;
}

/** The web's keys set without a service account, so web push is off. */
export function webPushKeysAlone(
  parsed: { FCM_WEB_API_KEY?: string },
  account: FcmAccount | null,
): boolean {
  return parsed.FCM_WEB_API_KEY !== undefined && account === null;
}
