import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { compareAppVersions, parseAppVersion } from "@app/utils/app-version";
import { SECOND } from "@app/utils/time";

const run = promisify(execFile);

/**
 * Says who signed a file, then the version signed with it, once Windows has found it whole. The
 * file's name comes from the feed: it goes by a variable, for no command to be written with it.
 */
const READ = [
  "$ErrorActionPreference = 'Stop'",
  "$signature = Get-AuthenticodeSignature -LiteralPath $env:BOARDY_INSTALLER",
  "if ($signature.Status -ne 'Valid') { exit 1 }",
  "$signature.SignerCertificate.Subject",
  "(Get-Item -LiteralPath $env:BOARDY_INSTALLER).VersionInfo.ProductVersion",
].join("; ");

/** Why Windows' installer may not take the place of the version `running`, or `null` if it may. */
export async function refusalOf(
  installer: string,
  publishers: readonly string[],
  running: string,
): Promise<string | null> {
  const windows = process.env.SystemRoot ?? "C:\\Windows";
  const read = await run(
    join(windows, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-Command", READ],
    {
      timeout: 20 * SECOND,
      windowsHide: true,
      // Another PowerShell that started the app leaves its own modules there, which this one fails on.
      env: { ...process.env, PSModulePath: undefined, BOARDY_INSTALLER: installer },
    },
  ).catch(() => null);
  if (!read) return "its signature could not be read";
  const [signer = "", version = ""] = read.stdout.split("\n").map((line) => line.trim());
  if (!publishers.includes(signer)) return "it is not the publisher's";
  // The feed may call an old installer new: only the version under the signature counts.
  const next = parseAppVersion(version);
  const now = parseAppVersion(running);
  return next && now && compareAppVersions(next, now) > 0 ? null : "it is no newer version";
}
