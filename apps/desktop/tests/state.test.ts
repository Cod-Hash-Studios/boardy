import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { scratchDirectory } from "@app/testing/files";
import { loadWindows, reachable, readWindows, type SavedWindow, saveWindows } from "../src/state";

const ORIGIN = "https://board.codhash.com";
const bounds = { x: 10, y: 20, width: 1200, height: 800 };
const window = (paths: string[], active = 0): SavedWindow => ({
  bounds,
  tabs: paths.map((path) => ({ path, title: path })),
  active,
});
const read = (windows: unknown, version = 1) =>
  readWindows(JSON.stringify({ version, windows }), ORIGIN);

describe("the windows found again", () => {
  it("come back as they were written", async () => {
    await using folder = await scratchDirectory("desktop-");
    const file = join(folder.path, "windows.json");
    // Two tabs, two organizations: each address names its own (decision 0039).
    const windows = [
      window(["/fr/boards/1?page=2#a", "/dashboard?org=acme", "/dashboard?org=beta"], 1),
      window(["/recents"]),
    ];
    await saveWindows(file, windows);
    expect(await loadWindows(file, ORIGIN)).toEqual(windows);
  });

  it("are none when the file is missing, cut short, or another version's", async () => {
    await using folder = await scratchDirectory("desktop-");
    expect(await loadWindows(join(folder.path, "missing.json"), ORIGIN)).toEqual([]);
    expect(readWindows('{"version":1,"windows":[{"bou', ORIGIN)).toEqual([]);
    expect(read([window(["/dashboard"])], 2)).toEqual([]);
    expect(read([{ ...window([]), tabs: [] }])).toEqual([]);
  });

  it("leave out the one entry unread, never the rest", () => {
    const endless = `/boards/1?q=${"a".repeat(3000)}`;
    expect(read([window([endless, "/a"], 1), window(["/b"])])).toEqual([
      window(["/a"]),
      window(["/b"]),
    ]);
    expect(read([{ bounds: "wide" }, { ...window([]), tabs: [] }, window(["/b"])])).toEqual([
      window(["/b"]),
    ]);
  });

  it("are the last used, past the most kept", async () => {
    await using folder = await scratchDirectory("desktop-");
    const file = join(folder.path, "windows.json");
    await saveWindows(
      file,
      Array.from({ length: 12 }, (_, at) => window([`/boards/${at}`])),
    );
    const found = await loadWindows(file, ORIGIN);
    expect(found).toHaveLength(10);
    expect(found.at(-1)?.tabs[0]?.path).toBe("/boards/11");
  });

  it("never open another site's tab, and keep the one shown", () => {
    const [found] = read([
      window(["https://example.test/", "//example.test/a", "javascript:alert(1)", "/a", "/b"], 4),
    ]);
    expect(found?.tabs.map(({ path }) => path)).toEqual(["/a", "/b"]);
    expect(found?.active).toBe(1);
    expect(read([window(["https://example.test/"])])).toEqual([]);
  });
});

describe("where a window opens again", () => {
  const screens = [{ x: 0, y: 0, width: 1512, height: 982 }];

  it("where it stood, while that is on a screen", () => {
    expect(reachable(bounds, screens)).toEqual(bounds);
    expect(reachable({ ...bounds, x: -1100 }, screens)).not.toBeNull();
  });

  it("where the system puts one, once its screen is gone or its bar out of reach", () => {
    expect(reachable({ ...bounds, x: 1600 }, screens)).toBeNull();
    expect(reachable({ ...bounds, x: -1190 }, screens)).toBeNull();
    expect(reachable({ ...bounds, y: 960 }, screens)).toBeNull();
    expect(reachable({ ...bounds, y: -300 }, screens)).toBeNull();
    expect(reachable(null, screens)).toBeNull();
  });
});
