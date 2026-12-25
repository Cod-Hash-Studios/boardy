import { UNANSWERED_CODES } from "@app/data/api-client";
import type { ErrorCode } from "@app/types";

/**
 * Maps Better Auth errors to translation keys under `auth.errors`, since its messages are English and technical.
 */

export type AuthErrorKey =
  | "invalidOtp"
  | "otpExpired"
  | "tooManyAttempts"
  | "rateLimited"
  | "sessionExpired"
  | "userNotFound"
  | "userBanned"
  | "emailTaken"
  | "invalidInput"
  | "organizationSlugTaken"
  | "organizationNotFound"
  | "alreadyMember"
  | "invitationInvalid"
  | "notAllowed"
  | "onlyOwner"
  | "soleOwner"
  | "adminByConfiguration"
  | "verifyEmail"
  | "confirmAddress"
  | "unavailable"
  | "generic";

export type ErrorSubject = "email" | "code" | "organizationName";

/**
 * Refusals about one typed value show on that field, where a screen reader reads them with it (WCAG 3.3.1).
 * Any other refusal goes to the top of the form.
 */
export const ERROR_SUBJECT: Partial<Record<AuthErrorKey, ErrorSubject>> = {
  invalidOtp: "code",
  otpExpired: "code",
  tooManyAttempts: "code",
  userNotFound: "email",
  userBanned: "email",
  emailTaken: "email",
  alreadyMember: "email",
  organizationSlugTaken: "organizationName",
};

export interface AuthClientError {
  code?: string;
  status?: number;
  message?: string;
}

/**
 * Codes as better-auth 1.7.5 emits them. A code renamed by an upgrade falls back to `generic`,
 * so check the changelog on each upgrade. An expired invitation arrives as `INVITATION_NOT_FOUND`.
 * `emailTaken` comes from sign-up only: `changeEmail` answers 200 so as not to reveal an account.
 */
const BY_CODE: Record<string, AuthErrorKey> = {
  INVALID_OTP: "invalidOtp",
  OTP_EXPIRED: "otpExpired",
  TOO_MANY_ATTEMPTS: "tooManyAttempts",
  SESSION_EXPIRED: "sessionExpired",
  USER_NOT_FOUND: "userNotFound",
  USER_ALREADY_EXISTS: "emailTaken",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "emailTaken",
  EMAIL_CAN_NOT_BE_UPDATED: "emailTaken",
  BANNED_USER: "userBanned",
  ORGANIZATION_ALREADY_EXISTS: "organizationSlugTaken",
  ORGANIZATION_NOT_FOUND: "organizationNotFound",
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: "alreadyMember",
  INVITATION_NOT_FOUND: "invitationInvalid",
  YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: "invitationInvalid",
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: "notAllowed",
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION: "notAllowed",
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER: "notAllowed",
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER: "notAllowed",
  YOU_ARE_NOT_ALLOWED_TO_CANCEL_THIS_INVITATION: "notAllowed",
  // Not `notAllowed`: the sole owner needs to know why they cannot leave.
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER: "onlyOwner",
  // An unproven address, such as an unverified Google sign-up. A code sign-in proves it.
  EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION: "verifyEmail",
  EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION: "verifyEmail",
};

/** The API's own codes on `/api/auth/*`, thrown by its hooks (`apps/api/src/modules/auth/config.ts`). */
const BY_API_CODE: Partial<Record<ErrorCode, AuthErrorKey>> = {
  ACCOUNT_BANNED: "userBanned",
  UNAUTHORIZED: "sessionExpired",
  VALIDATION_ERROR: "invalidInput",
  SOLE_OWNER_MUST_TRANSFER: "soleOwner",
  ADMIN_BY_CONFIGURATION: "adminByConfiguration",
  EMAIL_NOT_VERIFIED: "confirmAddress",
};

/** Takes the `error` a client call returns, or the `AuthCallError` a hook threw. */
export function authErrorKey(error: unknown): AuthErrorKey {
  if (error instanceof AuthCallError) return error.key;
  if (!error || typeof error !== "object") return "generic";
  const { code, status } = error as AuthClientError;
  if (code && UNANSWERED_CODES.has(code)) return "unavailable";
  if (status === 429) return "rateLimited";
  const mapped = code ? (BY_CODE[code] ?? BY_API_CODE[code as ErrorCode]) : undefined;
  if (mapped) return mapped;
  if (code?.startsWith("YOU_ARE_NOT_ALLOWED") || status === 403) return "notAllowed";
  return "generic";
}

/**
 * The Better Auth client returns `{ data, error }` and never throws, but TanStack Query needs a throw.
 * The message is the code, for a log. A person is shown `key`.
 */
export class AuthCallError extends Error {
  readonly key: AuthErrorKey;
  /** The retry policy in `@app/data/query-client` retries only network errors and 5xx. */
  readonly status?: number;

  constructor(error: AuthClientError) {
    super(error.code ?? error.message ?? "Better Auth call failed");
    this.name = "AuthCallError";
    this.key = authErrorKey(error);
    this.status = error.status;
  }
}

/** Used on both sides, so a prefetched value and a fetched one share a shape. */
export function unwrap<T>(result: { data: T | null; error: AuthClientError | null }): T {
  if (result.error) throw new AuthCallError(result.error);
  return result.data as T;
}

/**
 * A success with no session, or a 401. A fault such as the 500 `FAILED_TO_GET_SESSION`
 * says nothing about the session and must not sign anyone out.
 */
export function sessionIsGone(result: {
  data: unknown;
  error: { status: number } | null;
}): boolean {
  return result.error ? result.error.status === 401 : !result.data;
}
