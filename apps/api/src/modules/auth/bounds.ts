import { isUuid } from "@app/types";

// Limits for the free-text fields Better Auth accepts without any.

export interface FieldBounds {
  max: number;
  /** Counted once trimmed. */
  min?: number;
  /** An absolute https URL. */
  url?: boolean;
  pattern?: RegExp;
  /** Only where the column is nullable: Better Auth would pass a `null` on and fail as a 500. */
  nullable?: boolean;
}

export interface BoundsViolation {
  field: string;
  reason: "too_long" | "too_short" | "not_a_url" | "invalid_format" | "not_a_string";
}

/** An absent field passes. */
export function checkBounds(
  body: unknown,
  rules: Record<string, FieldBounds>,
): BoundsViolation | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  for (const [field, bounds] of Object.entries(rules)) {
    const value = record[field];
    if (value === undefined) continue;
    if (value === null) {
      if (bounds.nullable) continue;
      return { field, reason: "not_a_string" };
    }
    if (typeof value !== "string") return { field, reason: "not_a_string" };
    if (value.length > bounds.max) return { field, reason: "too_long" };
    if (bounds.min && value.trim().length < bounds.min) return { field, reason: "too_short" };
    if (bounds.url) {
      try {
        if (new URL(value).protocol !== "https:") return { field, reason: "not_a_url" };
      } catch {
        return { field, reason: "not_a_url" };
      }
    }
    if (bounds.pattern && !bounds.pattern.test(value)) return { field, reason: "invalid_format" };
  }
  return null;
}

const ID_FIELDS = ["organizationId", "memberId", "invitationId", "userId", "teamId"];

/**
 * Better Auth passes ids straight to Postgres, whose failed UUID cast would answer a 500.
 * `memberIdOrEmail` is an email when it contains "@", an id otherwise.
 */
export function malformedId(body: unknown, query: unknown): string | null {
  const sources: [unknown, string[]][] = [
    [body, ID_FIELDS],
    [query, [...ID_FIELDS, "id"]],
  ];
  for (const [source, fields] of sources) {
    if (!source || typeof source !== "object") continue;
    for (const field of fields) {
      const value = (source as Record<string, unknown>)[field];
      if (typeof value === "string" && !isUuid(value)) return field;
    }
  }
  const memberIdOrEmail = (body as { memberIdOrEmail?: unknown } | null | undefined)
    ?.memberIdOrEmail;
  if (
    typeof memberIdOrEmail === "string" &&
    !memberIdOrEmail.includes("@") &&
    !isUuid(memberIdOrEmail)
  ) {
    return "memberIdOrEmail";
  }
  return null;
}
