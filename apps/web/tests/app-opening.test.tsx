import { afterEach, describe, expect, it } from "bun:test";
import { readDesktopOpen } from "@app/types/modules/auth/desktop-links";
import { act, screen } from "@testing-library/react";
import { OpenInApp } from "@/components/open-in-app";
import { type AppOpening, type OpeningTab, watchOpening } from "@/lib/app-opening";
import { openedPath } from "@/lib/desktop-pages";
import { messageOf, renderWithProviders } from "./helpers/render";

/** A tab whose clock and focus are the test's. */
function tabOf() {
  const page = { hasFocus: true, visibilityState: "visible" as DocumentVisibilityState, now: 0 };
  const [win, doc] = [new EventTarget(), new EventTarget()];
  let timers: { id: number; at: number; run: () => void }[] = [];
  let last = 0;
  const tab = {
    window: Object.assign(win, {
      setTimeout: (run: () => void, ms: number) => {
        timers.push({ id: ++last, at: page.now + ms, run });
        return last;
      },
      clearTimeout: (id: number) => {
        timers = timers.filter((one) => one.id !== id);
      },
    }),
    document: Object.assign(doc, { hasFocus: () => page.hasFocus }),
    now: () => page.now,
  };
  Object.defineProperty(doc, "visibilityState", { get: () => page.visibilityState });
  const told: AppOpening[] = [];
  const stop = watchOpening((state) => told.push(state), tab as unknown as OpeningTab);
  const pass = (ms: number) => {
    page.now += ms;
    for (const one of timers.filter(({ at }) => at <= page.now)) {
      timers = timers.filter((other) => other !== one);
      one.run();
    }
  };
  return {
    told,
    stop,
    pass,
    blur: (isGone = true) => {
      page.hasFocus = !isGone;
      win.dispatchEvent(new Event("blur"));
    },
    focus: () => {
      page.hasFocus = true;
      win.dispatchEvent(new Event("focus"));
    },
    hide: () => {
      page.visibilityState = "hidden";
      doc.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

describe("a tab that called the app", () => {
  it("knows it opened once the browser's question was answered and the focus left at once", () => {
    const tab = tabOf();
    tab.blur();
    tab.pass(5000);
    expect(tab.told).toEqual(["away"]);
    tab.focus();
    tab.pass(200);
    tab.blur();
    tab.pass(1000);
    expect(tab.told).toEqual(["away", "opened"]);
  });

  it("knows it opened once its window is covered after it was left", () => {
    const tab = tabOf();
    tab.blur();
    tab.pass(400);
    tab.hide();
    tab.pass(0);
    expect(tab.told).toEqual(["opened"]);
  });

  it("never takes for the app a question unanswered or refused, another tab, nor a frame of the page", () => {
    const asked = tabOf();
    asked.blur();
    asked.pass(600_000);
    expect(asked.told).toEqual(["away"]);
    // Refused: the focus is back, and leaves later for something else.
    asked.focus();
    asked.pass(8000);
    asked.blur();
    asked.pass(5000);
    expect(asked.told).not.toContain("opened");
    const changed = tabOf();
    changed.blur();
    changed.hide();
    changed.pass(1000);
    expect(changed.told).not.toContain("opened");
    const framed = tabOf();
    framed.blur(false);
    framed.pass(5000);
    expect(framed.told).toEqual([]);
    const stayed = tabOf();
    stayed.stop();
    stayed.blur();
    stayed.pass(5000);
    expect(stayed.told).toEqual([]);
  });
});

describe("the address an agent gives", () => {
  afterEach(() => localStorage.clear());
  const t = messageOf();
  const PATH = "/boards/1?page=2";
  const open = (mayOpen: boolean) => {
    const [left, read]: [string[], string[]] = [[], []];
    renderWithProviders(
      <OpenInApp
        path={PATH}
        mayOpen={() => mayOpen}
        leave={(address) => left.push(address)}
        read={(path) => read.push(path)}
      />,
    );
    return { left, read };
  };

  it("opens the app once with no press, the browser's way in reach", () => {
    const { left, read } = open(true);
    expect(left.map(readDesktopOpen)).toEqual([PATH]);
    expect(read).toEqual([]);
    const inBrowser = screen.getByRole("link", { name: t("common.desktopApp.browser") });
    expect(inBrowser.getAttribute("href")).toBe(PATH);
    act(() => {});
  });

  it("shows the board where there is no app to open", () => {
    expect(open(false)).toEqual({ left: [], read: [PATH] });
  });

  it("stands for the board's own page, with what it says of it", () => {
    const search = { page: "2", screen: ["a b.html", "x"] };
    expect(openedPath("en", "/boards/[boardId]/play", "1", search)).toBe(
      "/boards/1/play?page=2&screen=a+b.html",
    );
    // An id is a part of a path, whatever it holds.
    expect(openedPath("en", "/boards/[boardId]", "../api", {})).toBe("/boards/..%2Fapi");
  });
});
