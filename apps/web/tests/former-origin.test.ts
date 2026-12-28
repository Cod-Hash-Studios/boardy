import { describe, expect, it } from "bun:test";
import { movedTo } from "@/lib/former-origin";

const APP = { appUrl: "https://new.example", former: ["https://old.example"] };
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Boardy/0.3.0 Chrome/150.0 Electron/45.8 Safari/537.36";

const asked = (host: string, path: string, { agent = "Mozilla/5.0", method = "GET" } = {}) =>
  movedTo(
    // As the server hands it on: the address it listens on, the host the person asked.
    new Request(`http://0.0.0.0:3000${path}`, { method, headers: { host, "user-agent": agent } }),
    APP,
  );

describe("a page asked on an origin the app had before", () => {
  it("is the same page on the origin of now, its query kept", () => {
    expect(asked("old.example", "/boards/1?page=2&x=%20a")).toBe(
      "https://new.example/boards/1?page=2&x=%20a",
    );
    expect(asked("old.example", "/", { method: "HEAD" })).toBe("https://new.example/");
  });

  it("never leads out of the app, whatever its path says", () => {
    for (const path of [
      "//evil.example/a",
      "/\\evil.example",
      "/@evil.example",
      "/.//evil.example",
    ])
      expect(new URL(asked("old.example", path) ?? "").origin).toBe("https://new.example");
  });

  it("is answered there for the Mac app built with it, and to a post", () => {
    expect(asked("old.example", "/dashboard", { agent: MAC })).toBeNull();
    expect(asked("old.example", "/login", { method: "POST" })).toBeNull();
  });

  it("is no matter of the app's own origin, nor of a host nobody named", () => {
    expect(asked("new.example", "/")).toBeNull();
    expect(asked("web.internal:3000", "/")).toBeNull();
    expect(asked("old.example.evil.example", "/")).toBeNull();
  });
});
