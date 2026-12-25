import type { ApiIssue, IssueLocation } from "@app/types";
import type { ValidationTargets } from "hono";
import { validator } from "hono-openapi";
import type { ZodType } from "zod";
import { AppError, issueAt } from "./errors";

type PathSegment = PropertyKey | { key: PropertyKey };

function segment(value: PathSegment): PropertyKey {
  return typeof value === "object" && value !== null ? value.key : value;
}

/** Where each target `validate()` reads lies in the request. A cookie is a header. */
const LOCATION_OF: Record<keyof ValidationTargets, IssueLocation> = {
  json: "body",
  form: "body",
  query: "query",
  param: "path",
  header: "header",
  cookie: "header",
};

/**
 * The only request validator. It wraps hono-openapi's, so every validated
 * input is documented, and answers failures as `ApiError` rather than the
 * default raw body.
 *
 *   app.post("/", auth, validate("json", createInvoiceSchema), createInvoiceHandler);
 */
export function validate<T extends ZodType, Target extends keyof ValidationTargets>(
  target: Target,
  schema: T,
) {
  return validator(target, schema, (result) => {
    if (result.success) return;
    const issues: ApiIssue[] = result.error.map((issue) =>
      issueAt(
        LOCATION_OF[target],
        (issue.path ?? []).map((p) => segment(p as PathSegment)),
        issue.message,
      ),
    );
    throw new AppError("Validation failed", "VALIDATION_ERROR", { issues });
  });
}
