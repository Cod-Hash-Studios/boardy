import { unverifiedClaims } from "../../common/jwt";

/**
 * An address change mails two links, each a JWT in `/verify-email`'s query.
 * The confirmation, to the old address, only mails the second link.
 * The verification, to the new address, changes it and signs a browser with no session in.
 */

export type EmailChangeStep = "confirmation" | "verification";

export interface EmailChangeLink {
  step: EmailChangeStep;
  email: string;
}

/** Unverified: it only decides a refusal, and the endpoint checks the signature next. */
export function emailChangeLink(token: unknown): EmailChangeLink | null {
  const { email, updateTo, requestType } = unverifiedClaims(token) ?? {};
  if (typeof email !== "string" || typeof updateTo !== "string") return null;
  return {
    step: requestType === "change-email-confirmation" ? "confirmation" : "verification",
    email,
  };
}

/** `url` may be absolute or a path. */
export function withQueryParam(url: string, name: string, value: string): string {
  const hashAt = url.indexOf("#");
  const base = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : url.slice(hashAt);
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}${encodeURIComponent(name)}=${encodeURIComponent(value)}${hash}`;
}
