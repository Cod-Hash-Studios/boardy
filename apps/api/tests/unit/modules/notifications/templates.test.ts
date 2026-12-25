import { describe, expect, it } from "bun:test";
import type { Locale } from "@app/types";
import { createElement } from "react";
import { render } from "react-email";
import { emailCopy } from "../../../../src/modules/notifications/copy";
import {
  DeleteAccountEmail,
  InvitationEmail,
  OtpEmail,
} from "../../../../src/modules/notifications/templates";

/**
 * Nothing else reads the rendered HTML. react-email v6 writes `lang="en"` on `<body>` and on
 * its wrapper `<td>`, whatever the message's language.
 */

const LOCALES: Locale[] = ["fr", "en"];
const INVITATION = {
  appName: "Acme",
  url: "https://app.example.test/invitation/tok_123",
  inviterName: "Alice",
  organizationName: "Contoso",
  role: "editor",
};

describe("transactional email rendering", () => {
  it.each(LOCALES)("declares the message locale on html and on body (%s)", async (locale) => {
    const html = await render(
      createElement(OtpEmail, { otp: "123456", type: "sign-in", locale, appName: "Acme" }),
    );
    // A screen reader announces `<body lang>`, the library's default, so both must hold.
    // Matched by attribute, since the library decides the attribute order.
    const bodyTag = html.match(/<body[^>]*>/)?.[0] ?? "";
    expect(html).toMatch(new RegExp(`<html[^>]*\\blang="${locale}"`));
    expect(bodyTag).toContain(`lang="${locale}"`);
    if (locale !== "en") expect(html).not.toContain('lang="en"');
  });

  it("delivers the code and the application name", async () => {
    const html = await render(
      createElement(OtpEmail, { otp: "482913", type: "sign-in", locale: "fr", appName: "Acme" }),
    );
    expect(html).toContain("482913");
    expect(html).toContain("Acme");
  });

  it("delivers the invitation link as an anchor and as readable text", async () => {
    const html = await render(createElement(InvitationEmail, { locale: "fr", ...INVITATION }));
    // The anchor for a client that renders it, the plain text for one that strips links.
    expect(html).toContain(`href="${INVITATION.url}"`);
    expect(html.split(INVITATION.url).length - 1).toBeGreaterThanOrEqual(2);
    expect(html).toContain("Contoso");
    expect(html).toContain("Alice");
  });

  it.each(LOCALES)("leaves no unfilled placeholder (%s)", async (locale) => {
    const html = await render(createElement(InvitationEmail, { locale, ...INVITATION }));
    // `fill()` leaves a placeholder it does not know verbatim in the message.
    expect(html).not.toMatch(/\{[a-z]+\}/);
  });

  it.each(LOCALES)(
    "tells a reader of the app's deletion link to open it on the phone, and no one else (%s)",
    async (locale) => {
      const props = { locale, appName: "Acme", url: "https://app.example.test/x" };
      // As the HTML writes it: an apostrophe escaped.
      const line = emailCopy[locale].deleteAccount.onThePhone.replaceAll("'", "&#x27;");
      expect(
        await render(createElement(DeleteAccountEmail, { ...props, onThePhone: true })),
      ).toContain(line);
      expect(
        await render(createElement(DeleteAccountEmail, { ...props, onThePhone: false })),
      ).not.toContain(line);
    },
  );
});
