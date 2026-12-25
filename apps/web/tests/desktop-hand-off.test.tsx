import { afterEach, describe, expect, it } from "bun:test";
import { LOCALES } from "@app/types";
import { readDesktopOpen } from "@app/types/modules/auth/desktop-links";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DesktopHandOff } from "@/components/desktop-hand-off";
import { publicEnv } from "@/config/env.public";
import { localizedPath } from "@/i18n/paths";
import { type Arrival, handOffOf } from "@/lib/desktop-hand-off";
import { opensInDesktopApp } from "@/lib/desktop-pages";
import { useDesktopApp } from "@/stores/desktop-app";
import { messageOf, renderWithProviders } from "./helpers/render";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";
const arrival: Arrival = {
  opens: true,
  path: "/fr/tableaux/1?page=2#a",
  navigation: "navigate",
  origin: "https://board.example.com",
  referrer: "",
  userAgent: CHROME,
  touchPoints: 0,
  framed: false,
};

afterEach(() => {
  useDesktopApp.getState().reset();
  localStorage.clear();
});

describe("a page opened in a browser that knows the desktop app", () => {
  it("is handed to it, from an address typed or another site's link", () => {
    expect(readDesktopOpen(handOffOf(arrival) ?? "")).toBe(arrival.path);
    expect(handOffOf({ ...arrival, referrer: "https://chat.example.com/" })).not.toBeNull();
  });

  it.each([
    ["the app is not known here", { opens: null }],
    ["the person turned it off", { opens: false }],
    ["it is reloaded", { navigation: "reload" }],
    ["it is gone back to", { navigation: "back_forward" }],
    ["it is reached inside the document", { navigation: null }],
    ["it is opened from the product", { referrer: "https://board.example.com/dashboard" }],
    ["it is in the app", { userAgent: CHROME.replace("Safari", "Electron/45.8.2 Safari") }],
    ["it is on a phone", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 20_0 like Mac OS X)" }],
    ["it is on an iPad, which says it is a Mac", { touchPoints: 5 }],
    ["it is in a frame", { framed: true }],
    ["its path is none", { path: "//example.test/" }],
  ] satisfies [string, Partial<Arrival>][])("stays when %s", (_why, change) => {
    expect(handOffOf({ ...arrival, ...change })).toBeNull();
  });
});

it("a sign-in hands on a board or a project alone, in every language", () => {
  for (const locale of LOCALES) {
    const to = (page: Parameters<typeof localizedPath>[1], params = {}) =>
      opensInDesktopApp(`${localizedPath(locale, page, params)}?page=2`);
    expect(to("/boards/[boardId]", { boardId: "1" })).toBe(true);
    expect(to("/boards/[boardId]/play", { boardId: "1" })).toBe(true);
    expect(to("/projects/[projectId]", { projectId: "1" })).toBe(true);
    expect(to("/p/[token]", { token: "1" })).toBe(false);
    expect(to("/shared/[token]", { token: "1" })).toBe(false);
    expect(to("/desktop/authorize")).toBe(false);
  }
});

describe("the bar that says so", () => {
  const t = messageOf();
  const title = t("common.desktopApp.opened", { app: publicEnv.appName });
  function opened(change: Partial<Arrival> = {}) {
    const left: string[] = [];
    renderWithProviders(
      <DesktopHandOff
        arrive={() => ({ ...arrival, ...change })}
        leave={(address) => left.push(address)}
      />,
    );
    return left;
  }
  const press = (key: string) =>
    userEvent.click(screen.getByRole("button", { name: t(`common.desktopApp.${key}`) }));

  it("opens the app once, and closes for who continues here", async () => {
    useDesktopApp.getState().found();
    expect(opened()).toEqual([handOffOf(arrival) ?? ""]);
    expect(screen.getByRole("region", { name: title })).not.toBeNull();
    await press("stay");
    expect(screen.queryByRole("region", { name: title })).toBeNull();
    expect(useDesktopApp.getState().opens).toBe(true);
  });

  it("is turned off for good, which a new sign-in of the app leaves as chosen", async () => {
    useDesktopApp.getState().found();
    opened();
    await press("never");
    expect(screen.queryByRole("region", { name: title })).toBeNull();
    useDesktopApp.getState().found();
    expect(useDesktopApp.getState().opens).toBe(false);
  });

  it("shows nothing for a page that stays", () => {
    expect(opened({ opens: null })).toEqual([]);
    expect(screen.queryByRole("region", { name: title })).toBeNull();
  });
});
