import { describe, expect, it } from "bun:test";
import {
  destinationOf,
  isPresetCookie,
  mayAskAgents,
  mayFrameLoad,
  mayUse,
  switchesOf,
} from "../src/guards";

const ORIGIN = "https://boardy.design";

describe("where an address leads", () => {
  it.each([
    [`${ORIGIN}/dashboard`, "app"],
    [`${ORIGIN}/boards/1?page=2#a`, "app"],
    ["https://example.test/a", "system"],
    ["http://example.test/", "system"],
    ["mailto:person@example.test", "system"],
    // Look-alikes of the origin.
    ["https://boardy.design.example.test/", "system"],
    ["https://boardy.design:8443/", "system"],
    ["http://boardy.design/", "system"],
    // A name before the host shows the person another site than the one it opens.
    ["https://boardy.design@example.test/", "none"],
    ["https://person:word@boardy.design/", "none"],
    // What the system would run, or what reads the machine.
    ["file:///etc/passwd", "none"],
    ["javascript:alert(1)", "none"],
    ["data:text/html,hello", "none"],
    ["blob:https://boardy.design/1", "none"],
    ["ms-msdt:/id", "none"],
    ["smb://example.test/share", "none"],
    ["com.codhash.boardy://signed-in", "none"],
    ["about:blank", "none"],
    ["", "none"],
    ["not an address", "none"],
  ] as const)("%s leads to %s", (address, expected) => {
    expect(destinationOf(address, ORIGIN)).toBe(expected);
  });
});

describe("what a frame inside a page may load", () => {
  it.each([
    ["https://screens.example.test/1", true],
    ["about:srcdoc", true],
    ["about:blank", true],
    ["data:text/html,hello", true],
    ["blob:https://boardy.design/1", true],
    ["http://example.test/", false],
    ["file:///etc/passwd", false],
    ["boardy-shell://shell/index.html", false],
    ["com.codhash.boardy://signed-in", false],
    ["not an address", false],
  ])("%s: %p", (address, expected) => {
    expect(mayFrameLoad(address, ORIGIN)).toBe(expected);
  });

  it("loads http only from an app served over http, a developer's own", () => {
    expect(mayFrameLoad("http://localhost:4001/1", "http://localhost:3000")).toBe(true);
  });
});

describe("what a page may use of the machine", () => {
  const page = { url: `${ORIGIN}/boards/1`, isMainFrame: true };

  it("copies and fills the screen, from the product's own page", () => {
    expect(mayUse("clipboard-sanitized-write", page, ORIGIN)).toBe(true);
    expect(mayUse("fullscreen", page, ORIGIN)).toBe(true);
  });

  it.each([
    "media",
    "geolocation",
    "notifications",
    "clipboard-read",
    "hid",
    "openExternal",
    "new",
  ])("never %s", (permission) => {
    expect(mayUse(permission, page, ORIGIN)).toBe(false);
  });

  it("gives a screen's frame nothing, nor another site", () => {
    expect(mayUse("fullscreen", { ...page, isMainFrame: false }, ORIGIN)).toBe(false);
    expect(mayUse("fullscreen", { ...page, url: "https://example.test/" }, ORIGIN)).toBe(false);
    expect(mayUse("fullscreen", { ...page, url: "" }, ORIGIN)).toBe(false);
  });
});

it("reads the theme's preset on the product's own host alone", () => {
  const preset = { name: "board-theme", domain: "boardy.design" };
  expect(isPresetCookie(preset, ORIGIN)).toBe(true);
  expect(isPresetCookie({ ...preset, domain: "screens.example.test" }, ORIGIN)).toBe(false);
  expect(isPresetCookie({ ...preset, name: "theme" }, ORIGIN)).toBe(false);
});

describe("the switches a program was started with", () => {
  const argv = ["/opt/boardy", "--log-net-log=/tmp/a=b", "-remote-debugging-pipe", "com.a://b"];

  it("are read by one dash or two, without their value", () => {
    expect(switchesOf(argv, "darwin")).toEqual(["log-net-log", "remote-debugging-pipe"]);
  });

  it("are read by a slash too on Windows, where their case does not count", () => {
    const windows = ["C:\\Boardy.exe", "/Host-Rules=MAP * a.test", "--SSL-Key-Log-File=C:\\k"];
    expect(switchesOf(windows, "win32")).toEqual(["host-rules", "ssl-key-log-file"]);
  });
});

describe("who may ask for the agents of the machine", () => {
  it("a page of the product, never a frame nor another origin", () => {
    expect(mayAskAgents({ origin: ORIGIN, isMainFrame: true }, ORIGIN)).toBe(true);
    for (const asker of [
      { origin: ORIGIN, isMainFrame: false },
      // A board's screen, whose sandbox gives it no origin.
      { origin: "null", isMainFrame: false },
      { origin: "null", isMainFrame: true },
      { origin: "https://example.test", isMainFrame: true },
      { origin: "http://boardy.design", isMainFrame: true },
      { origin: "boardy-shell://shell", isMainFrame: true },
    ])
      expect(mayAskAgents(asker, ORIGIN)).toBe(false);
  });
});
