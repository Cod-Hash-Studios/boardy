import { digits, LIMITS } from "@app/types";
import { type ReservedMailDomain, reservedMailDomain } from "@app/utils/mail-domains";
import { MINTED_SECRET_MIN_LENGTH, placeholder } from "@app/utils/secrets";
import { z } from "zod";
import { csvList } from "../../config/lists";
import { privateKeyOf } from "../../config/push";

/** Schemes a browser page can have as its origin. `MOBILE_APP_SCHEME` must be none of them. */
const BROWSER_SCHEMES = new Set([
  "http",
  "https",
  "ws",
  "wss",
  "file",
  "data",
  "blob",
  "javascript",
  "about",
  "chrome-extension",
  "moz-extension",
  "safari-web-extension",
  "ms-browser-extension",
]);

const emailList = csvList.pipe(
  z.array(z.email()).transform((list) => list.map((e) => e.toLowerCase())),
);

/** Reserved names where no one receives mail. Not `.invalid`, which is the guests' placeholder. */
const REVIEW_DOMAINS: ReadonlySet<ReservedMailDomain | null> = new Set(["example", "test"]);

export const AUTH_ENV = {
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 chars (64+ in production)"),
  /** `2:<new>,1:<old>`, current first. */
  BETTER_AUTH_SECRETS: z
    .string()
    .optional()
    .transform((value, context) => {
      // Empty is unset, as Better Auth reads it too.
      if (!value) return undefined;
      const secrets: { version: number; value: string }[] = [];
      for (const entry of value.split(",")) {
        const match = /^\s*(\d+):(.+)$/.exec(entry);
        const secret = match?.[2]?.trim();
        if (!match || !secret) {
          context.addIssue({
            code: "custom",
            message:
              "BETTER_AUTH_SECRETS entries are <version>:<secret>, the version a whole number",
          });
          return z.NEVER;
        }
        const version = Number(match[1]);
        if (secrets.some((known) => known.version === version)) {
          context.addIssue({
            code: "custom",
            message: `BETTER_AUTH_SECRETS names version ${version} twice`,
          });
          return z.NEVER;
        }
        secrets.push({ version, value: secret });
      }
      return secrets;
    }),
  /** The native app's scheme (`myapp` for `myapp://`). Unset, no native app signs in. */
  MOBILE_APP_SCHEME: z
    .string()
    .regex(/^[a-z][a-z0-9+.-]*$/, "a URL scheme: lowercase letters, digits, +, . or -")
    .refine(
      (scheme) => !BROWSER_SCHEMES.has(scheme),
      "a native app's own scheme, not one a browser serves pages from",
    )
    .optional(),
  /** Granted the platform `admin` role when an account is created with the address verified. */
  ADMIN_EMAILS: emailList,
  /** Refused in production, except on a loopback-only stack (`E2E_LOOPBACK_ONLY`). */
  AUTH_TEST_OTP: z.string().regex(digits(LIMITS.signInCodeDigits)).optional(),
  /** The app stores' review account: all three or none (`./review-account.ts`). */
  REVIEW_ACCOUNT_EMAIL: z
    .email()
    .transform((email) => email.toLowerCase())
    .refine(
      (email) => REVIEW_DOMAINS.has(reservedMailDomain(email)),
      "an address on a domain RFC 2606 reserves (.test, .example, example.com, .net, .org), which no one receives mail at; not .invalid, the guests' placeholder, which sign-in refuses",
    )
    .optional(),
  REVIEW_ACCOUNT_CODE: z
    .string()
    .regex(/^\d+$/, "digits alone: the app's number pad types it")
    .min(MINTED_SECRET_MIN_LENGTH, `${MINTED_SECRET_MIN_LENGTH} digits at least`)
    .refine((code) => !placeholder(code), "a code generated, not a placeholder")
    .optional(),
  REVIEW_ACCOUNT_UNTIL: z.iso.date().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Decision 0021. An Android token's audience is the web client, so it also needs `GOOGLE_CLIENT_ID`. */
  GOOGLE_IOS_CLIENT_ID: z.string().optional(),
  GOOGLE_ANDROID_CLIENT_ID: z.string().optional(),
  /** Comma-separated bundle ids Apple's tokens may be addressed to. Unset, Apple is not offered. */
  APPLE_CLIENT_IDS: z
    .string()
    .optional()
    .transform((value) =>
      (value ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id.length > 0),
    ),
  /**
   * Sign in with Apple on the web (decision 0021), all four or none: the Services ID the web signs
   * in as, the team, and the Sign in with Apple key whose `.p8` signs the client secret.
   */
  APPLE_WEB_CLIENT_ID: z.string().trim().min(1).optional(),
  APPLE_TEAM_ID: z.string().trim().min(1).optional(),
  APPLE_KEY_ID: z.string().trim().min(1).optional(),
  APPLE_PRIVATE_KEY: z
    .string()
    .optional()
    .transform((value, context) => {
      if (value === undefined || value.trim() === "") return undefined;
      const key = privateKeyOf(value);
      if (key) return key;
      context.addIssue({ code: "custom", message: "APPLE_PRIVATE_KEY is no PKCS #8 key in PEM" });
      return z.NEVER;
    }),
  /** GitHub's web sign-in, an OAuth app's: the button is hidden unless both are set. */
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
};
