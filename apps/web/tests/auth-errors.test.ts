import { describe, expect, it } from "bun:test";
import { AuthCallError, authErrorKey, sessionIsGone, unwrap } from "@/lib/auth/errors";

describe("authErrorKey", () => {
  it("maps Better Auth codes to translation keys", () => {
    expect(authErrorKey({ code: "INVALID_OTP" })).toBe("invalidOtp");
    expect(authErrorKey({ code: "OTP_EXPIRED" })).toBe("otpExpired");
    expect(authErrorKey({ code: "TOO_MANY_ATTEMPTS" })).toBe("tooManyAttempts");
    expect(authErrorKey({ code: "SESSION_EXPIRED" })).toBe("sessionExpired");
  });

  it("maps the codes the API's own hooks give, and no English message", () => {
    expect(authErrorKey({ code: "VALIDATION_ERROR", status: 400 })).toBe("invalidInput");
    expect(authErrorKey({ code: "SOLE_OWNER_MUST_TRANSFER", status: 400 })).toBe("soleOwner");
    expect(authErrorKey({ code: "ADMIN_BY_CONFIGURATION", status: 400 })).toBe(
      "adminByConfiguration",
    );
    expect(authErrorKey({ code: "ACCOUNT_BANNED", status: 403 })).toBe("userBanned");
    expect(authErrorKey({ code: "UNAUTHORIZED", status: 401 })).toBe("sessionExpired");
    expect(authErrorKey({ status: 400, message: "Invalid email" })).toBe("generic");
  });

  it("asks an unproven address to be confirmed before an invitation", () => {
    expect(authErrorKey({ code: "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION", status: 403 })).toBe(
      "verifyEmail",
    );
  });

  it("asks the address held to be proven before it is changed", () => {
    expect(authErrorKey({ code: "EMAIL_NOT_VERIFIED", status: 403 })).toBe("confirmAddress");
  });

  it("says the service is unavailable when the request got no answer", () => {
    // From the browser (`lib/auth/client.ts`) and from the proxy (`lib/api/proxy.ts`).
    expect(authErrorKey({ code: "NETWORK_ERROR", status: 503 })).toBe("unavailable");
    expect(authErrorKey({ code: "TIMEOUT", status: 504 })).toBe("unavailable");
    expect(authErrorKey({ code: "BAD_GATEWAY", status: 502 })).toBe("unavailable");
    expect(authErrorKey({ code: "SERVICE_UNAVAILABLE", status: 503 })).toBe("unavailable");
    expect(authErrorKey({ code: "GATEWAY_TIMEOUT", status: 504 })).toBe("unavailable");
  });

  it("recognises rate limiting by status before looking at the code", () => {
    expect(authErrorKey({ status: 429, code: "INVALID_OTP" })).toBe("rateLimited");
  });

  it("falls back to generic", () => {
    expect(authErrorKey(null)).toBe("generic");
    expect(authErrorKey({ code: "SOMETHING_NEW" })).toBe("generic");
    expect(authErrorKey({})).toBe("generic");
    expect(authErrorKey(new Error("Invalid something"))).toBe("generic");
  });
});

describe("unwrap", () => {
  it("returns the data of a call that succeeded", () => {
    expect(unwrap({ data: { id: "o1" }, error: null })).toEqual({ id: "o1" });
  });

  it("throws the error of a call that failed, keeping its key and its status", () => {
    let thrown: unknown;
    try {
      unwrap({ data: null, error: { code: "ORGANIZATION_NOT_FOUND", status: 400 } });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AuthCallError);
    // The retry policy reads the status, and a person reads the key.
    expect((thrown as AuthCallError).status).toBe(400);
    expect(authErrorKey(thrown)).toBe("organizationNotFound");
  });
});

describe("sessionIsGone", () => {
  it("is true for a success with no session, and for a 401", () => {
    expect(sessionIsGone({ data: null, error: null })).toBe(true);
    expect(sessionIsGone({ data: null, error: { status: 401 } })).toBe(true);
  });

  it("is false for a session, and for a fault that says nothing about it", () => {
    expect(sessionIsGone({ data: { session: {} }, error: null })).toBe(false);
    expect(sessionIsGone({ data: null, error: { status: 500 } })).toBe(false);
    expect(sessionIsGone({ data: null, error: { status: 503 } })).toBe(false);
  });
});
