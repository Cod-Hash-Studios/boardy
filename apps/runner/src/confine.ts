import { existsSync } from "node:fs";
import { homedir } from "node:os";

/**
 * The walls around every program started here: it sees the system's own files, itself and one
 * person's folder. The program has no tool that opens a file; the walls hold if one day it had.
 */

export interface Walls {
  /** The one program that runs, whatever folder it stands in. */
  readonly program: string;
  /** The person's folder, all that it may write. */
  readonly folder: string;
}

/** Read alone. What a program needs to run and to reach a site by its name; the rest is not there. */
const SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib64"];
const NAMES = [
  "/etc/ssl",
  "/etc/ca-certificates",
  "/etc/resolv.conf",
  "/etc/hosts",
  "/etc/nsswitch.conf",
  // Who it runs as, by name: some of the system's calls fail without.
  "/etc/passwd",
  "/etc/group",
];

/** Mounts and processes of its own, which end with the one that started them. */
function bubblewrap({ program, folder }: Walls): string[] {
  const seen = [...SYSTEM, ...NAMES, program].flatMap((path) => ["--ro-bind-try", path, path]);
  return [
    "bwrap",
    "--unshare-all",
    "--share-net",
    "--die-with-parent",
    // Before what is seen, which may stand in it.
    "--tmpfs",
    "/tmp",
    ...seen,
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--bind",
    folder,
    folder,
    "--",
  ];
}

/** A developer's Mac: nothing of theirs is read, no browser opens, and their keychain stays shut. */
const SEATBELT = `(version 1)
(allow default)
(deny process-exec* (literal "/usr/bin/open") (literal "/usr/bin/osascript") (literal "/usr/bin/security"))
(deny file-read-data file-write* (subpath (param "HOME")) (subpath (param "PEOPLE")))
(allow file-read-data (literal (param "PROGRAM")))
(allow file-read-data file-write* (subpath (param "FOLDER")))`;

const seatbelt = ({ program, folder }: Walls, data: string): string[] => [
  "/usr/bin/sandbox-exec",
  ...Object.entries({ HOME: homedir(), PEOPLE: data, PROGRAM: program, FOLDER: folder }).flatMap(
    ([name, value]) => ["-D", `${name}=${value}`],
  ),
  "-p",
  SEATBELT,
];

/** What starts a program behind them; there is no way to start one without. */
export function walled(walls: Walls, data: string): { file: string; before: readonly string[] } {
  const [file = "", ...before] =
    process.platform === "linux"
      ? bubblewrap(walls)
      : process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec")
        ? seatbelt(walls, data)
        : [];
  if (!file) throw new Error(`No walls are known for ${process.platform}`);
  return { file, before };
}
