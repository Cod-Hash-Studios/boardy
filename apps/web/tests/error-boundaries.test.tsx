import { beforeEach, expect, it, spyOn } from "bun:test";
import { DEFAULT_LOCALE, LOCALES } from "@app/types";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AppError from "@/app/[locale]/(app)/error";
import LocaleError from "@/app/[locale]/error";
import GlobalError from "@/app/global-error";
import { publicEnv } from "@/config/env.public";
import { messageOf, renderWithProviders } from "./helpers/render";

/**
 * Next's `reset` re-renders the same failed server payload, while `retry` refreshes the route first.
 * Only `retry` recovers a page that failed because the API was down.
 */

const t = messageOf();
const failure = Object.assign(new Error("API unavailable"), { digest: "4213" });

beforeEach(() => {
  // Boundaries log what they catch, and React warns about the global boundary's nested <html>.
  spyOn(console, "error").mockImplementation(() => {});
});

function boundaryProps() {
  const calls: string[] = [];
  return {
    calls,
    props: {
      error: failure,
      reset: () => calls.push("reset"),
      retry: () => calls.push("retry"),
    },
  };
}

it("retries the app's page by refreshing it, not by rendering the failure again", async () => {
  const { calls, props } = boundaryProps();
  renderWithProviders(<AppError {...props} />);
  await userEvent.click(screen.getByRole("button", { name: t("common.retry") }));
  expect(calls).toEqual(["retry"]);
});

it("retries a public page the same way", async () => {
  const { calls, props } = boundaryProps();
  renderWithProviders(<LocaleError {...props} />);
  await userEvent.click(screen.getByRole("button", { name: t("common.retry") }));
  expect(calls).toEqual(["retry"]);
});

it("names the document after the error, in every boundary", () => {
  // Replacing a segment can leave the head without a title, so the boundary writes its own.
  for (const Boundary of [AppError, LocaleError]) {
    document.title = "";
    const { unmount } = renderWithProviders(<Boundary {...boundaryProps().props} />);
    expect(document.title).toBe(`${t("common.error")} · ${publicEnv.appName}`);
    unmount();
  }
});

it("titles the replaced page with a heading of the first level, in every boundary", () => {
  for (const Boundary of [AppError, LocaleError]) {
    const { unmount } = renderWithProviders(<Boundary {...boundaryProps().props} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(t("common.error"));
    unmount();
  }
});

/** Reads the title, since happy-dom drops an `<html>` rendered inside the body and its `lang` with it. */
function globalBoundaryTitle(path: string): string | null {
  window.history.pushState({}, "", path);
  const { unmount } = render(<GlobalError {...boundaryProps().props} />);
  const title = screen.getByRole("heading", { level: 1 }).textContent;
  unmount();
  return title;
}

it("speaks the language of the page's address in the global boundary", () => {
  // The browser's language is fixed, so distinct titles can only come from the address.
  const titles = new Set(LOCALES.map((locale) => globalBoundaryTitle(`/${locale}/dashboard`)));
  expect(titles.size).toBe(LOCALES.length);
});

it("falls back to the default locale when the address names none", () => {
  expect(globalBoundaryTitle("/nowhere")).toBe(globalBoundaryTitle(`/${DEFAULT_LOCALE}/`));
});

it("retries from the global boundary the same way", async () => {
  const { calls, props } = boundaryProps();
  // React 19 renders <html> and <body> into the document's own.
  // Here that <body> may be marked as a container by an earlier portal, and a click would loop forever.
  const page = document.implementation.createHTMLDocument("");
  const view = render(<GlobalError {...props} />, {
    container: page.body.appendChild(page.createElement("div")),
  });
  // A created document has no window, which user-event and visibility checks need.
  act(() => view.getByRole("button", { hidden: true }).click());
  expect(calls).toEqual(["retry"]);
});
