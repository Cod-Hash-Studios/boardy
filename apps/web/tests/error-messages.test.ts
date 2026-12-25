import { describe, expect, it } from "bun:test";
import { ApiRequestError } from "@app/data/api-client";
import { read } from "@app/testing/files";
import { ERROR_CODES, ERROR_OWNER, type ErrorCode, LOCALES, STATUS_OF } from "@app/types";
import { messageFiles } from "@/i18n/domains";
import { type CommonErrorKey, errorHomeOf, errorKeyOf } from "@/lib/error-key";

/** Read from `STATUS_OF`, not a web list, so a new 4xx code without its sentence fails here. */

const REFUSALS = ERROR_CODES.filter((code) => {
  const status = STATUS_OF[code];
  return status !== null && status >= 400 && status < 500;
});

async function messages(locale: string): Promise<Record<string, unknown>> {
  const domains: Record<string, unknown> = {};
  for (const { domain, path } of messageFiles([locale]))
    domains[domain] = JSON.parse(await read(path));
  return domains;
}

function refusal(code: ErrorCode): ApiRequestError {
  return new ApiRequestError({
    status: STATUS_OF[code] ?? 400,
    code,
    message: "The API's own sentence, never shown",
  });
}

describe("the sentence of an API error", () => {
  it("is read from the registry", () => {
    expect(REFUSALS).toContain("VALIDATION_ERROR");
    expect(REFUSALS).not.toContain("INTERNAL_ERROR");
  });

  for (const locale of LOCALES) {
    it(`exists for every refusal in ${locale}, where its code's owner words it`, async () => {
      const all = await messages(locale);
      const said = (code: CommonErrorKey) => {
        const [domain = "", group = ""] = errorHomeOf(code).split(".");
        const errors = (all[domain] as Record<string, Record<string, string>> | undefined)?.[group];
        return errors !== undefined && code in errors;
      };
      expect(REFUSALS.filter((code) => !said(code as CommonErrorKey))).toEqual([]);
    });
  }

  it("is looked up in the namespace of the part that declares its code", () => {
    expect(errorHomeOf("CONFLICT")).toBe("common.errors");
    expect(errorHomeOf("unavailable")).toBe("common.errors");
    expect(errorHomeOf("generic")).toBe("common.errors");
    expect(errorHomeOf("NOTIFICATION_NOT_FOUND")).toBe("notifications.errors");
    for (const code of REFUSALS)
      if (ERROR_OWNER[code] !== "platform")
        expect(errorHomeOf(code as CommonErrorKey)).toBe(`${ERROR_OWNER[code]}.errors`);
  });

  it("is the refusal's own, never the generic one", () => {
    expect(REFUSALS.filter((code) => errorKeyOf(refusal(code)) !== code)).toEqual([]);
  });

  it("says a request that got no answer could not reach the service", () => {
    for (const code of [
      "NETWORK_ERROR",
      "TIMEOUT",
      "BAD_GATEWAY",
      "SERVICE_UNAVAILABLE",
      "GATEWAY_TIMEOUT",
    ]) {
      const unanswered = new ApiRequestError({ message: "", code: code as ErrorCode });
      expect(errorKeyOf(unanswered)).toBe("unavailable");
    }
  });

  it("is generic for a fault or anything that is not an API error", () => {
    expect(errorKeyOf(refusal("INTERNAL_ERROR"))).toBe("generic");
    expect(errorKeyOf(new Error("boom"))).toBe("generic");
    expect(errorKeyOf(undefined)).toBe("generic");
  });

  /** `auth.errors` also holds Better Auth's keys (`lib/auth/errors.ts`). */
  it("in a module's own words is keyed by a code the API answers", async () => {
    const known = new Set<string>([...ERROR_CODES, "unavailable", "generic"]);
    const strays: string[] = [];
    for (const [domain, content] of Object.entries(await messages("en"))) {
      if (domain === "auth") continue;
      const nested = Object.entries(content as Record<string, unknown>);
      for (const [key, value] of nested) {
        if (key !== "errors" || typeof value !== "object" || value === null) continue;
        for (const code of Object.keys(value)) {
          if (!known.has(code)) strays.push(`${domain}.errors.${code}`);
        }
      }
    }
    expect(strays).toEqual([]);
  });
});
