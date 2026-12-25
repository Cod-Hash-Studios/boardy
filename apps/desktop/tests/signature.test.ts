import { afterEach, beforeEach, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refusalOf } from "../src/signature";

const PUBLISHER = "CN=Example Ltd, O=Example Ltd, C=GB";
const { SystemRoot } = process.env;
let windows: string;

/** Stands in for Windows' PowerShell, by a script of the shell. */
function powershell(does: string): void {
  const folder = join(windows, "System32/WindowsPowerShell/v1.0");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "powershell.exe"), `#!/bin/sh\n${does}\n`, { mode: 0o755 });
}
const says = (signer: string, version: string) => `printf '%s\\r\\n' '${signer}' '${version}'`;
const refusal = (file = "next.exe") => refusalOf(file, [PUBLISHER], "1.4.0");

beforeEach(() => {
  windows = mkdtempSync(join(tmpdir(), "windows-"));
  process.env.SystemRoot = windows;
});
afterEach(() => {
  rmSync(windows, { recursive: true, force: true });
  if (SystemRoot === undefined) delete process.env.SystemRoot;
  else process.env.SystemRoot = SystemRoot;
});

it("takes a newer installer of the publisher's", async () => {
  powershell(says(PUBLISHER, "1.10.0"));
  expect(await refusal()).toBeNull();
});

it.each([
  ["a firm of the same name", "CN=Example Ltd, O=Another Firm, C=GB"],
  ["a longer name", `${PUBLISHER}, OU=Another Firm`],
  ["the name inside another field", `CN=Another Firm, O="${PUBLISHER}"`],
  ["nobody", ""],
])("refuses the signature of %s", async (_who, signer) => {
  powershell(says(signer, "9.0.0"));
  expect(await refusal()).toBe("it is not the publisher's");
});

it.each(["1.3.9", "1.4.0", "", "9.0.0-beta.1", "newer"])(
  "refuses the publisher's own version %p, whatever the feed calls it",
  async (version) => {
    powershell(says(PUBLISHER, version));
    expect(await refusal()).toBe("it is no newer version");
  },
);

it("refuses what it cannot read", async () => {
  expect(await refusal()).toBe("its signature could not be read");
  powershell(`${says(PUBLISHER, "9.0.0")}; exit 1`);
  expect(await refusal()).toBe("its signature could not be read");
});

it("writes no command with the file's name, which the feed chose", async () => {
  const name = "a’;New-Item owned;‘ $(id) & 'b.exe";
  const heard = join(windows, "heard");
  powershell(`printf '%s' "$*" > '${heard}'; printf '%s' "$BOARDY_INSTALLER" > '${heard}-file'`);
  await refusal(name);
  expect(readFileSync(heard, "utf8")).toContain("$env:BOARDY_INSTALLER");
  expect(readFileSync(heard, "utf8")).not.toContain("New-Item");
  expect(readFileSync(`${heard}-file`, "utf8")).toBe(name);
});
