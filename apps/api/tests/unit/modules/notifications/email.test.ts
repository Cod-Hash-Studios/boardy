import { describe, expect, it } from "bun:test";
import { localePrefix } from "@app/types";
import { invitationUrl } from "../../../../src/modules/notifications/email";

describe("invitationUrl", () => {
  it("joins the public origin and the localized path with one slash", () => {
    // `BETTER_AUTH_URL` with and without a trailing slash name the same origin.
    for (const base of ["https://app.example.test", "https://app.example.test/"]) {
      expect(invitationUrl(base, "en", "0f8b2c1e-7a4d-4c2e-9b1a-3d5e6f7a8b9c")).toBe(
        `https://app.example.test${localePrefix("en")}/invitations/0f8b2c1e-7a4d-4c2e-9b1a-3d5e6f7a8b9c`,
      );
    }
  });
});
