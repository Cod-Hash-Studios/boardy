import { describe, expect, it } from "bun:test";
import { sessionExpired } from "../../../../src/modules/auth/policies";

describe("sessionExpired", () => {
  /** A database session always carries a `Date`, so only a unit test reaches this, such as a session parsed from JSON. */
  it("counts a session whose start time is unreadable as past its bound", () => {
    expect(sessionExpired({ impersonatedBy: "operator", createdAt: "not a date" })).toBe(
      "impersonation",
    );
    expect(sessionExpired({ createdAt: new Date(Number.NaN) })).toBe("lifetime");
    expect(sessionExpired({ createdAt: undefined })).toBe("lifetime");
  });

  it("leaves a session inside its bound alone", () => {
    expect(sessionExpired({ impersonatedBy: "operator", createdAt: new Date() })).toBeNull();
    expect(sessionExpired({ createdAt: new Date() })).toBeNull();
  });
});
