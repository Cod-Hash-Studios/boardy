/**
 * The shape of an error body, apart from the codes it carries (`api.ts`): only the API validates
 * and describes it, and the codes load on every page, which would load zod with them.
 */
import { z } from "zod";
import { ERROR_CODES, ISSUE_LOCATIONS } from "./api";

/**
 * One faulty value, as a JSON pointer into one part of the request (`""` for the whole part).
 * `message` is for a log, and a screen words its own.
 */
export const apiIssueSchema = z
  .object({
    in: z.enum(ISSUE_LOCATIONS),
    pointer: z.string().meta({
      description:
        "RFC 6901 JSON pointer into that part: /lines/0/amount, a header by its lowercase name.",
    }),
    message: z.string().meta({ description: "For a log, never shown to a person." }),
  })
  .meta({ id: "ApiIssue", description: "One part of the request at fault." });
export type ApiIssue = z.infer<typeof apiIssueSchema>;

/**
 * Every error body, from the API or the web's proxy: RFC 9457 Problem Details.
 * A client branches on `code`. `detail` says nothing beyond the code at 500 and above.
 */
export const apiErrorSchema = z
  .object({
    type: z.literal("about:blank"),
    title: z.string().meta({ description: "The status's phrase." }),
    status: z.int(),
    detail: z.string(),
    /** Absent when the client chose a request id that is not a UUID. */
    instance: z
      .string()
      .meta({
        format: "uri",
        description: "This occurrence: urn:uuid:<request id>, when the id is a UUID.",
      })
      .optional(),
    /** What a person quotes to an operator. */
    requestId: z
      .string()
      .meta({ description: "The id the request was logged under, as X-Request-Id carries it." })
      .optional(),
    code: z.enum(ERROR_CODES),
    /** Present on `VALIDATION_ERROR` and `INVALID_CURSOR` only. */
    issues: z
      .array(apiIssueSchema)
      .meta({ description: "The parts of the request at fault, on a 400." })
      .optional(),
  })
  .meta({
    id: "ApiError",
    description: "RFC 9457 Problem Details, served as application/problem+json.",
  });
export type ApiError = z.infer<typeof apiErrorSchema>;
