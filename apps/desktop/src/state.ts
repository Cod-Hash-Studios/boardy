import { readFile, rename, writeFile } from "node:fs/promises";
import { z } from "zod";
import { TABS_MAX } from "./tabs";

/** What the app finds again at its next start: where its windows stood, and their tabs. */

const WINDOWS_MAX = 10;

const rectangleSchema = z.object({
  x: z.int(),
  y: z.int(),
  width: z.int().positive(),
  height: z.int().positive(),
});
export type Rectangle = z.infer<typeof rectangleSchema>;

const tabSchema = z.object({ path: z.string().max(2048), title: z.string().max(500) });
// Its tabs are read one by one, so one unread costs no other.
const windowSchema = z.object({
  bounds: rectangleSchema.nullable(),
  tabs: z.array(z.unknown()).max(TABS_MAX),
  active: z.int().nonnegative(),
});
export type SavedWindow = Omit<z.infer<typeof windowSchema>, "tabs"> & {
  tabs: z.infer<typeof tabSchema>[];
};

const stateSchema = z.object({
  version: z.literal(1),
  windows: z.array(z.unknown()).max(WINDOWS_MAX),
});

/** An address of the product without its origin, the only form a tab is kept in; `null` otherwise. */
export function pathOn(address: string, origin: string): string | null {
  if (!URL.canParse(address, origin)) return null;
  const url = new URL(address, origin);
  return url.origin === origin && !url.username && !url.password
    ? url.pathname + url.search + url.hash
    : null;
}

/**
 * The windows a file's text holds. The file is the machine's, so anything may have written it: one
 * unread, or a tab of another site, is left out rather than opened.
 */
export function readWindows(text: string, origin: string): SavedWindow[] {
  let written: unknown;
  try {
    written = JSON.parse(text);
  } catch {
    return [];
  }
  const state = stateSchema.safeParse(written);
  if (!state.success) return [];
  return state.data.windows.flatMap((written) => {
    const window = windowSchema.safeParse(written);
    if (!window.success) return [];
    const tabs = window.data.tabs.flatMap((entry, at) => {
      const tab = tabSchema.safeParse(entry);
      const path = tab.success ? pathOn(tab.data.path, origin) : null;
      return !tab.success || path === null ? [] : [{ at, kept: { ...tab.data, path } }];
    });
    if (tabs.length === 0) return [];
    const active = tabs.findIndex(({ at }) => at === window.data.active);
    return [{ ...window.data, tabs: tabs.map(({ kept }) => kept), active: Math.max(active, 0) }];
  });
}

/** Enough of the title bar on a screen to take the window by. */
const REACH = 80;

/** `null` when the screen it stood on is gone, so the window opens where the system puts one. */
export function reachable(
  bounds: Rectangle | null,
  screens: readonly Rectangle[],
): Rectangle | null {
  if (!bounds) return null;
  const seen = screens.some(
    (screen) =>
      Math.min(bounds.x + bounds.width, screen.x + screen.width) - Math.max(bounds.x, screen.x) >=
        REACH &&
      bounds.y >= screen.y &&
      bounds.y <= screen.y + screen.height - REACH,
  );
  return seen ? bounds : null;
}

export async function loadWindows(file: string, origin: string): Promise<SavedWindow[]> {
  return readWindows(await readFile(file, "utf8").catch(() => ""), origin);
}

/**
 * The last used come last, the ones kept past the most. Written beside then renamed, so a stop in
 * the middle leaves the last whole file.
 */
export async function saveWindows(file: string, windows: readonly SavedWindow[]): Promise<void> {
  const state: z.infer<typeof stateSchema> = {
    version: 1,
    windows: windows.slice(-WINDOWS_MAX),
  };
  await writeFile(`${file}.new`, JSON.stringify(state), { mode: 0o600 });
  await rename(`${file}.new`, file);
}
