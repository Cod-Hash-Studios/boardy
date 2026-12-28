import { describe, expect, it } from "bun:test";
import { LIMITS, LOCALES } from "@app/types";
import { fireEvent, screen } from "@testing-library/react";
import {
  Cookies,
  DeleteAccount,
  LegalNotice,
  Privacy,
  TermsOfUse,
} from "@/app/[locale]/(marketing)/_components/legal-content";
import { SiteFooter } from "@/components/site-footer";
import { localizedPath } from "@/i18n/paths";
import { LEGAL_PAGES } from "@/i18n/public-pages";
import { LEGAL_FACTS } from "@/legal/facts";
import { STORAGES, UNWALKED_STORAGES } from "@/legal/storages";
import { TERMS } from "@/legal/terms";
import { type LegalFacts, NOT_USED, type Placeholder } from "@/legal/types";
import { asWritten, messageOf, renderWithProviders } from "./helpers/render";

const FACTS: LegalFacts = {
  ships: true,
  publisher: {
    name: "Acme SAS",
    legalForm: "SAS au capital de 10 000 €",
    address: "12 rue de la Paix, 75002 Paris",
    registration: "RCS Paris 123 456 789",
    vat: "FR12123456789",
    director: "Camille Martin",
    email: "privacy@acme.fr",
  },
  host: {
    name: "Example Hosting GmbH",
    address: "Musterstraße 1, 10115 Berlin",
    country: "DE",
  },
  processors: {
    sentry: {
      name: "Functional Software, Inc.",
      purpose: "errors",
      countries: ["DE", "US"],
      retentionDays: 30,
    },
    posthog: { name: "PostHog, Inc.", purpose: "analytics", countries: ["DE"], retentionDays: 1 },
    resend: {
      name: "Resend, Inc.",
      purpose: "email",
      countries: ["US"],
      retentionDays: "[Resend's email retention, in days]",
    },
    "object-storage": NOT_USED,
    "ai-assemblyai": NOT_USED,
    "ai-openai-compatible": NOT_USED,
    google: "[Google, or not used]",
    fcm: {
      name: "Google Ireland Limited",
      purpose: "push",
      countries: ["IE", "US"],
      retentionDays: 28,
    },
    apple: {
      name: "Apple Distribution International Ltd.",
      purpose: "sign-in",
      countries: ["IE", "US"],
      retentionDays: 30,
    },
    github: NOT_USED,
    expo: NOT_USED,
  },
  retention: { logsDays: 14, backupsDays: "[The backups' retention, in days]" },
};

const shows = (text: string) => document.body.textContent?.includes(text) ?? false;

describe("the legal pages", () => {
  for (const locale of LOCALES) {
    const t = messageOf(locale);

    it(`the legal notice names the publisher and the host, in ${locale}`, () => {
      renderWithProviders(<LegalNotice facts={FACTS} />, { locale });
      const { publisher, host } = FACTS;
      const facts = [...Object.values(publisher), host.name, host.address];
      expect(facts.filter((fact) => !shows(fact))).toEqual([]);
      expect(shows(t("legal.countries.DE"))).toBe(true);
      // Those whose software the pages carry, each in the words of its licence.
      expect(document.querySelector('a[href="/licences.txt"]')).not.toBeNull();
    });

    it(`the privacy page names the controller, the host and each processor in use, in ${locale}`, () => {
      renderWithProviders(<Privacy facts={FACTS} hostsAgents={false} />, { locale });
      const shown = [
        FACTS.publisher.name,
        FACTS.publisher.email,
        FACTS.host.name,
        "Functional Software, Inc.",
        "PostHog, Inc.",
        "Resend, Inc.",
        "[Google, or not used]",
        // Sign in with Apple hands over an address and a name.
        "Apple Distribution International Ltd.",
        t("legal.purposes.sign-in"),
        t("legal.privacy.data.signIn"),
        "Google Ireland Limited",
        t("legal.purposes.push"),
        t("legal.privacy.data.push"),
        t("legal.purposes.errors"),
        `${t("legal.countries.DE")}, ${t("legal.countries.US")}`,
        t("legal.privacy.retention.invitation", { days: LIMITS.invitationRetentionDays }),
        t("legal.privacy.retention.notifications", { days: LIMITS.notificationRetentionDays }),
        t("legal.privacy.retention.ai", { days: LIMITS.aiProposalKeptDays }),
        // A figure in the locale's words, and a placeholder as written.
        t("legal.privacy.retention.logs", {
          period: t("legal.privacy.retention.days", { count: 14 }),
        }),
        t("legal.privacy.retention.backups", { period: "[The backups' retention, in days]" }),
        t("legal.privacy.recipients.kept", {
          period: t("legal.privacy.retention.days", { count: 1 }),
        }),
        t("legal.privacy.recipients.kept", { period: "[Resend's email retention, in days]" }),
      ];
      expect(shown.filter((fact) => !shows(fact))).toEqual([]);
      // The host and the six processors in use. A vendor written `NOT_USED` is no recipient.
      const recipients = screen.getByText(FACTS.host.name).closest("ul");
      expect(recipients?.children.length).toBe(7);
    });

    it(`the privacy page names who reads the audience statistics, in ${locale}`, () => {
      renderWithProviders(<Privacy facts={FACTS} hostsAgents={false} />, { locale });
      expect(shows(t("legal.privacy.recipients.admins"))).toBe(true);
    });

    const SAYS: Record<(typeof LOCALES)[number], { audience: string[]; retention: string[] }> = {
      en: {
        audience: [
          "the steps of sign-up and onboarding you reach (by name)",
          "two codes derived from your address, one with your browser",
          "store nothing on your device",
        ],
        retention: ["normally within about an hour"],
      },
    };
    it(`the privacy page's audience and retention paragraphs say what is stored, in ${locale}`, () => {
      const said = (key: string) => t(key, { months: LIMITS.statsKeptMonths });
      expect(
        SAYS[locale].audience.filter(
          (phrase) => !said("legal.privacy.data.audience").includes(phrase),
        ),
      ).toEqual([]);
      expect(
        SAYS[locale].retention.filter(
          (phrase) => !said("legal.privacy.retention.audience").includes(phrase),
        ),
      ).toEqual([]);
    });

    const paragraphs: Record<string, (t: ReturnType<typeof messageOf>) => string> = {
      "what the audience statistics count, and on what basis": (t) =>
        t("legal.privacy.data.audience"),
      "how long the audience statistics are kept": (t) =>
        t("legal.privacy.retention.audience", { months: LIMITS.statsKeptMonths }),
      "that a person's days of use are counted, under legitimate interest": (t) =>
        t("legal.privacy.data.activity", { email: FACTS.publisher.email }),
      "how long a person's days of use are kept": (t) =>
        t("legal.privacy.retention.activity", { months: LIMITS.statsKeptMonths }),
    };
    for (const [what, paragraph] of Object.entries(paragraphs)) {
      it(`the privacy page says ${what}, in ${locale}`, () => {
        renderWithProviders(<Privacy facts={FACTS} hostsAgents={false} />, { locale });
        expect(shows(paragraph(t))).toBe(true);
      });
    }

    it(`the deletion page gives the link's hours and the publisher's address, in ${locale}`, () => {
      renderWithProviders(<DeleteAccount facts={FACTS} />, { locale });
      expect(
        shows(t("legal.deleteAccount.how.steps", { hours: LIMITS.accountDeletionHours })),
      ).toBe(true);
      expect(shows(FACTS.publisher.email)).toBe(true);
      expect(
        screen.getByRole("link", { name: t("legal.deleteAccount.how.openAccount") }),
      ).toHaveProperty("tagName", "A");
    });

    it(`the terms page shows the terms of its locale, in ${locale}`, () => {
      renderWithProviders(<TermsOfUse terms={TERMS[locale]} />, { locale });
      const [first] = TERMS[locale];
      expect(screen.getByRole("heading", { level: 2, name: first.heading })).toHaveProperty(
        "tagName",
        "H2",
      );
    });

    it(`the table of contents links every section of the page, in its order, in ${locale}`, () => {
      renderWithProviders(<TermsOfUse terms={TERMS[locale]} />, { locale });
      const toc = screen.getByRole("navigation", { name: t("legal.toc.label") });
      const links = [...toc.querySelectorAll("a")];
      expect(links.map((link) => link.textContent?.replace(/^\d+/, ""))).toEqual(
        TERMS[locale].map((section) => section.heading),
      );
      // Each link leads to the section whose title it shows.
      const reached = links.map(
        (link) => document.querySelector(`${link.getAttribute("href")} h2`)?.textContent,
      );
      expect(reached).toEqual(TERMS[locale].map((section) => section.heading));
      // Before any scroll, the first section is the one being read.
      expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([
        "location",
        ...links.slice(1).map(() => null),
      ]);
    });

    it(`the table of contents marks the section being read as the page scrolls, in ${locale}`, () => {
      renderWithProviders(<TermsOfUse terms={TERMS[locale]} />, { locale });
      const toc = screen.getByRole("navigation", { name: t("legal.toc.label") });
      const current = () => toc.querySelector("a[aria-current]")?.getAttribute("href");
      const last = TERMS[locale].length;
      /** A screen 800 tall on a page 5000 long, scrolled to `scrollY`, each section's title at its `tops`. */
      const scrolledTo = (scrollY: number, tops: (index: number) => number) => {
        for (const [name, value] of [
          ["scrollY", scrollY],
          ["innerHeight", 800],
        ] as const)
          Object.defineProperty(window, name, { configurable: true, value });
        Object.defineProperty(document.documentElement, "scrollHeight", {
          configurable: true,
          value: 5000,
        });
        document.querySelectorAll("section[id]").forEach((section, index) => {
          section.getBoundingClientRect = () => ({ top: tops(index) }) as DOMRect;
        });
        fireEvent.scroll(window);
      };
      const { scrollY, innerHeight } = window;
      try {
        // The third title passed the reading line, 240 down the screen; the fourth has not.
        scrolledTo(1000, (index) => (index - 2) * 300 + 200);
        expect(current()).toBe("#section-3");
        // At the page's end the last sections never reach the line: the last is the one read,
        scrolledTo(4200, (index) => (index - last + 1) * 150 + 700);
        expect(current()).toBe(`#section-${last}`);
        // unless the address names one whose title is on screen, as a click on its link does.
        window.location.hash = `#section-${last - 1}`;
        scrolledTo(4200, (index) => (index - last + 1) * 150 + 700);
        expect(current()).toBe(`#section-${last - 1}`);
        // Back at the top, the first again.
        scrolledTo(0, (index) => index * 300 + 200);
        expect(current()).toBe("#section-1");
      } finally {
        window.location.hash = "";
        for (const [name, value] of Object.entries({ scrollY, innerHeight }))
          Object.defineProperty(window, name, { configurable: true, writable: true, value });
        Reflect.deleteProperty(document.documentElement, "scrollHeight");
      }
    });

    it(`the cookies page names every storage the web keeps, in ${locale}`, () => {
      renderWithProviders(<Cookies />, { locale });
      const names = [...STORAGES, ...UNWALKED_STORAGES].map((storage) => storage.name);
      expect(names.filter((name) => !shows(name))).toEqual([]);
      // Better Auth's impersonation keeps the admin's session aside, on a path no walk takes.
      expect(names).toContain("*.admin_session");
      expect(shows(t("legal.cookies.purposes.analytics"))).toBe(true);
    });
  }

  it("the privacy page says nothing of push where the product sends none", () => {
    renderWithProviders(
      <Privacy
        hostsAgents={false}
        facts={{ ...FACTS, processors: { ...FACTS.processors, fcm: NOT_USED } }}
      />,
    );
    const t = messageOf();
    expect(shows(t("legal.privacy.data.push"))).toBe(false);
    expect(shows(t("legal.privacy.data.signIn"))).toBe(true);
  });

  // The product's facts name a real country, so the placeholder is handed here.
  it("shows the product's facts, and a value still in brackets as written", () => {
    const country: Placeholder = "[Host's country]";
    renderWithProviders(
      <LegalNotice facts={{ ...LEGAL_FACTS, host: { ...LEGAL_FACTS.host, country } }} />,
    );
    expect(screen.queryByText(LEGAL_FACTS.publisher.name, asWritten)).not.toBeNull();
    expect(screen.queryByText(country, asWritten)).not.toBeNull();
  });

  it("the footer links the legal notice, the privacy, the terms and the cookies, with or without analytics", () => {
    renderWithProviders(<SiteFooter analyticsKey={undefined} />);
    const t = messageOf();
    const nav = screen.getByRole("navigation", { name: t("common.footer.label") });
    const links = [...nav.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(links).toEqual(
      (["legal", "privacy", "terms", "cookies"] as const).map((page) =>
        localizedPath("en", LEGAL_PAGES[page].pathname),
      ),
    );
  });
});

it("HST-08: the privacy page says what a plugged-in agent leaves, only where one may be plugged in", () => {
  const said = messageOf()("legal.privacy.data.hosted");
  const { unmount } = renderWithProviders(<Privacy facts={FACTS} hostsAgents={false} />);
  expect(screen.queryByText(said)).toBeNull();
  unmount();
  renderWithProviders(<Privacy facts={FACTS} hostsAgents />);
  expect(screen.getByText(said)).not.toBeNull();
  expect(screen.getByText(messageOf()("legal.privacy.retention.hosted"))).not.toBeNull();
});
