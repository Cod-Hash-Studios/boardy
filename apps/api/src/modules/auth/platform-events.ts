import type { ClientAddress } from "../../common/client-ip";
import { log } from "../../common/logger";

/**
 * Events that belong to no organization or outlive it, so `audit_log`, which requires one, cannot hold them.
 * They go to the log by design. A product that must show them needs its own table, retention and erasure path.
 * Logged at `warn` because they are rare and drains alert on level.
 */

export type PlatformEvent =
  | "platform.role_set"
  | "platform.user_banned"
  | "platform.user_unbanned"
  | "platform.user_removed"
  | "platform.impersonation_started"
  | "platform.impersonation_stopped"
  | "platform.organization_deleted"
  | "platform.broadcast_created"
  | "platform.broadcast_updated"
  | "platform.broadcast_scheduled"
  | "platform.broadcast_cancelled"
  | "platform.broadcast_test_sent";

export interface PlatformEventFields {
  /** An id, never a name or address: the log is beyond the reach of an account's erasure. */
  actorId: string | null;
  targetId?: string | null;
  /** Small, flat, and never a whole record. */
  detail?: Record<string, string | number | boolean | null>;
  requestId?: string;
}

export function recordPlatformEvent(event: PlatformEvent, fields: PlatformEventFields): void {
  log.warn("platform event", {
    event,
    actorId: fields.actorId,
    targetId: fields.targetId ?? null,
    ...(fields.requestId ? { requestId: fields.requestId } : {}),
    ...(fields.detail ?? {}),
  });
}

/**
 * Account access events (OWASP ASVS V16). A record names the account by id, never by email, code or token:
 * a log is read by more people, and kept longer, than the account it describes.
 * Failures log at `warn`, successes at `info`.
 */
export type SecurityEvent =
  | "auth.signed_in"
  | "auth.sign_in_failed"
  | "auth.code_exhausted"
  | "auth.signed_out"
  | "auth.email_change_requested"
  | "auth.email_changed"
  | "auth.anonymous_created"
  | "auth.account_linked"
  | "auth.account_deleted"
  | "auth.review_signed_in"
  | "auth.throttled"
  | "auth.refused";

const FAILURES = new Set<SecurityEvent>([
  "auth.sign_in_failed",
  "auth.code_exhausted",
  "auth.throttled",
  "auth.refused",
]);

export interface SecurityEventFields {
  userId: string | null;
  clientAddress: ClientAddress | null;
  /** Without the query, where a link's token travels. */
  path?: string;
  code?: string;
  /** `email-otp`, `google` or `apple`. */
  method?: string;
}

export function recordSecurityEvent(event: SecurityEvent, fields: SecurityEventFields): void {
  const emit = FAILURES.has(event) ? log.warn : log.info;
  emit("account event", {
    event,
    userId: fields.userId,
    clientAddress: fields.clientAddress,
    ...(fields.path ? { path: fields.path } : {}),
    ...(fields.code ? { code: fields.code } : {}),
    ...(fields.method ? { method: fields.method } : {}),
  });
}
