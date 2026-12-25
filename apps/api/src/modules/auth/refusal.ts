import { type RefusalCode, STATUS_OF } from "@app/types";
import { APIError } from "better-auth/api";

// Each refusal is remembered with its code, so it is recorded as a security event wherever it surfaces.
const refused = new WeakMap<object, RefusalCode>();

/**
 * Better Auth's own error, so its client reads the usual shape. The status always comes from `STATUS_OF`.
 * Built here alone, a guideline no check reads, so `/api/auth/*` answers one status per code.
 */
export function authRefusal(
  code: RefusalCode,
  message: string,
  headers?: Record<string, string>,
): APIError {
  const error = new APIError(STATUS_OF[code], { message, code }, headers);
  refused.set(error, code);
  return error;
}

/** A refusal answered as a redirect, as Better Auth refuses an emailed link. */
export function refusalRedirect(redirect: Error, code: RefusalCode): Error {
  refused.set(redirect, code);
  return redirect;
}

export function refusalCode(error: unknown): RefusalCode | null {
  return typeof error === "object" && error !== null ? (refused.get(error) ?? null) : null;
}

/**
 * Better Auth's own answer for an invitation it cannot accept. Reused wherever its own answer
 * would differ and so reveal that the invitation exists elsewhere.
 */
export function invitationNotFound(): APIError {
  return new APIError("BAD_REQUEST", {
    message: "Invitation not found",
    code: "INVITATION_NOT_FOUND",
  });
}

/** Better Auth's own answer for a missing member, so another organization's member looks the same. */
export function memberNotFound(): APIError {
  return new APIError("BAD_REQUEST", {
    message: "Member not found",
    code: "MEMBER_NOT_FOUND",
  });
}

/** Better Auth's own answer for a missing organization, so one the caller is not in looks the same. */
export function organizationNotFound(): APIError {
  return new APIError("BAD_REQUEST", {
    message: "Organization not found",
    code: "ORGANIZATION_NOT_FOUND",
  });
}
