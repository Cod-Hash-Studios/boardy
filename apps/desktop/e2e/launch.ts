import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { _electron, type ElectronApplication } from "@playwright/test";

const PACKAGE = join(import.meta.dirname, "..");
const BUNDLE = "Electron.app";
/** Chromium's own screen, which nothing draws, of a laptop's size. */
const HEADLESS = ["--ozone-platform=headless", "--ozone-override-screen-size=1440,900"];
/** The specs read the app in English, whatever the machine speaks: a Mac's setting, over its own. */
const ENGLISH = process.platform === "darwin" ? ["-AppleLanguages", "(en)"] : [];

/**
 * Electron's program. On macOS a copy whose `Info.plist` makes it an agent: the system draws the
 * Dock icon of any other before its first line runs. The copy shares its blocks with the original.
 */
export function quietElectron(folder: string): string {
  const program: string = createRequire(import.meta.url)("electron");
  if (process.platform !== "darwin") return program;
  const at = program.indexOf(BUNDLE) + BUNDLE.length;
  const copy = join(folder, BUNDLE);
  execFileSync("cp", ["-Rc", program.slice(0, at), copy]);
  const plist = join(copy, "Contents", "Info.plist");
  writeFileSync(
    plist,
    readFileSync(plist, "utf8").replace("<dict>", "<dict><key>LSUIElement</key><true/>"),
  );
  return copy + program.slice(at);
}

export interface Start {
  readonly program: string;
  readonly origin: string;
  readonly data: string;
  readonly shown: boolean;
  readonly env?: Readonly<Record<string, string>>;
}

/** How the app is started, whoever starts it. */
export function command({ program, origin, data, shown, env = {} }: Start) {
  return {
    executablePath: program,
    cwd: data,
    args: [...(process.platform === "linux" ? HEADLESS : []), PACKAGE, ...ENGLISH],
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      BOARDY_DESKTOP_QUIET: shown ? "0" : "1",
      BOARDY_DESKTOP_ORIGIN: origin,
      BOARDY_DESKTOP_DATA: data,
      // Never the machine's own agents: a folder of its own, empty but in the agents' journey.
      BOARDY_DESKTOP_AGENTS: join(data, "programs"),
      ...env,
    },
  };
}

export const launch = (start: Start): Promise<ElectronApplication> =>
  _electron.launch(command(start));
