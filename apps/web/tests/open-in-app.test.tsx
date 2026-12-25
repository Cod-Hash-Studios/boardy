import { describe, expect, it, spyOn } from "bun:test";
import { LOCALES } from "@app/types";
import { screen } from "@testing-library/react";
import {
  OpenInApp,
  type OpenInAppWords,
} from "@/app/[locale]/(marketing)/app/delete-account/open-in-app";
import { asWritten, messageOf, renderWithProviders } from "./helpers/render";

describe("the page that hands a deletion to the app", () => {
  const TOKEN = "noxfkp2qpg8mieiglmolgrjjlhzor7kt";
  /** Assigning `hash` an empty string would leave its `#`. */
  const fragment = (hash: string) =>
    window.history.replaceState(null, "", `${window.location.pathname}${hash}`);
  const t = messageOf();
  const words = Object.fromEntries(
    (["body", "button", "address", "onThePhone", "noToken", "noApp"] as const).map((key) => [
      key,
      t(`legal.openInApp.${key}`),
    ]),
  ) as OpenInAppWords;

  it("opens the app's link with the fragment's token, and shows it beside a button", async () => {
    fragment(`#token=${TOKEN}`);
    const opened: string[] = [];
    renderWithProviders(
      <OpenInApp scheme="testapp" words={words} open={(url) => opened.push(url)} />,
    );
    const link = `testapp://delete-account?token=${TOKEN}`;
    expect(opened).toEqual([link]);
    const button = await screen.findByRole("link", { name: t("legal.openInApp.button") });
    expect(button.getAttribute("href")).toBe(link);
    expect(screen.queryByText(link, asWritten)).not.toBeNull();
    expect(screen.queryByText(t("legal.openInApp.onThePhone"), asWritten)).not.toBeNull();
  });

  it("opens nothing without a token", async () => {
    fragment("");
    const opened: string[] = [];
    renderWithProviders(
      <OpenInApp scheme="testapp" words={words} open={(url) => opened.push(url)} />,
    );
    expect(await screen.findByText(t("legal.openInApp.noToken"), asWritten)).not.toBeNull();
    expect(opened).toEqual([]);
  });

  it("opens nothing without the app's scheme, whatever the link holds", async () => {
    fragment(`#token=${TOKEN}`);
    const opened: string[] = [];
    const logged = spyOn(console, "error").mockImplementation(() => undefined);
    renderWithProviders(<OpenInApp scheme={null} words={words} open={(url) => opened.push(url)} />);
    expect(await screen.findByText(t("legal.openInApp.noApp"), asWritten)).not.toBeNull();
    expect(opened).toEqual([]);
    // A deletion the web cannot hand on is stranded, so it is reported.
    expect(logged.mock.calls.map(([message]) => String(message))).toContain(
      "a deletion asked from the app reached a web without MOBILE_APP_SCHEME",
    );
  });

  it("answers with no referrer and no cache, in every locale, over the site's headers", async () => {
    const config = (await import("../next.config")).default;
    const rules = (await config.headers?.()) ?? [];
    const site = rules.findIndex((rule) => rule.source === "/(.*)");
    for (const locale of LOCALES) {
      const at = rules.findIndex((rule) => rule.source === `/${locale}/app/delete-account`);
      expect(at).toBeGreaterThan(site);
      expect(rules[at]?.headers).toEqual([
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cache-Control", value: "no-store" },
      ]);
    }
  });
});
