/**
 * Runs the binaries that have no npm package. `bun install` fetches the pinned
 * release and checks its SHA-256, so a run needs no network or Docker.
 * Upgrading means a new version and its checksums.
 */

import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib";

interface PinnedRelease {
  version: string;
  url: (version: string, asset: string) => string;
  assets: Readonly<Record<string, { asset: string; sha256: string }>>;
  /** The binary's path inside the archive, when it is not at its root. */
  member?: (asset: string) => string;
}

export const RELEASES = {
  // What a change of `/api/v1` breaks for a deployed client (`./oasdiff.ts`).
  oasdiff: {
    version: "1.41.0",
    url: (version, asset) =>
      `https://github.com/oasdiff/oasdiff/releases/download/v${version}/oasdiff_${version}_${asset}.tar.gz`,
    assets: {
      "linux-x64": {
        asset: "linux_amd64",
        sha256: "96365453163118e6503eb71742643d9ee67f91aedbaadd1a1ce9c6213e3b71c7",
      },
      "linux-arm64": {
        asset: "linux_arm64",
        sha256: "8d4b8ddd467440885675db918e229ab8db330111c6428eb864e7eb766a7f4071",
      },
      // One universal binary for both Mac architectures.
      "darwin-x64": {
        asset: "darwin_all",
        sha256: "0452671a98a290ab7c5e49b274fdc77b34c5cdb595b4305cfdb64ae011f7f1ee",
      },
      "darwin-arm64": {
        asset: "darwin_all",
        sha256: "0452671a98a290ab7c5e49b274fdc77b34c5cdb595b4305cfdb64ae011f7f1ee",
      },
    },
  },
  gitleaks: {
    version: "8.30.1",
    url: (version, asset) =>
      `https://github.com/gitleaks/gitleaks/releases/download/v${version}/gitleaks_${version}_${asset}.tar.gz`,
    assets: {
      "linux-x64": {
        asset: "linux_x64",
        sha256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
      },
      "linux-arm64": {
        asset: "linux_arm64",
        sha256: "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080",
      },
      "darwin-x64": {
        asset: "darwin_x64",
        sha256: "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709",
      },
      "darwin-arm64": {
        asset: "darwin_arm64",
        sha256: "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5",
      },
    },
  },
  // Every Markdown link of the tracked documents, offline (`scripts/check-links.ts`).
  lychee: {
    version: "0.24.2",
    url: (version, asset) =>
      `https://github.com/lycheeverse/lychee/releases/download/lychee-v${version}/lychee-${asset}.tar.gz`,
    member: (asset) => `lychee-${asset}/lychee`,
    assets: {
      "linux-x64": {
        asset: "x86_64-unknown-linux-musl",
        sha256: "73657a111819a30c47c08352896796f23d64e4eb2b3ed39b6d32149241566fc5",
      },
      "linux-arm64": {
        asset: "aarch64-unknown-linux-musl",
        sha256: "5d0b0e3aeab240f41920c633a6eaf97599be6eedda034b36e858ede7dba5e535",
      },
      "darwin-x64": {
        asset: "x86_64-apple-darwin",
        sha256: "887503a9cff667d322b8d0892b40bf49976eb9507af8483220a3706cdad55978",
      },
      "darwin-arm64": {
        asset: "aarch64-apple-darwin",
        sha256: "c9d3740ea2d891854d37116c9fba840f37b6e7c89d330e7db84ac333631c4977",
      },
    },
  },
} as const satisfies Record<string, PinnedRelease>;

export type Tool = keyof typeof RELEASES;

/** Kept by version, so a bumped version fetches its own. */
export const binaryPath = (tool: Tool, root = ROOT) =>
  join(root, "node_modules", ".cache", tool, RELEASES[tool].version, tool);

/**
 * Extracts into its own folder, then renames into place, so an interrupted
 * extraction never looks installed.
 */
export async function install(tool: Tool, root = ROOT): Promise<string> {
  const target = binaryPath(tool, root);
  if (existsSync(target)) return target;
  const { version, url, assets } = RELEASES[tool];
  const { member } = RELEASES[tool] as PinnedRelease;
  const release = (assets as PinnedRelease["assets"])[`${process.platform}-${process.arch}`];
  if (!release)
    throw new Error(
      `${tool} ${version} has no release pinned for ${process.platform}-${process.arch}`,
    );
  const address = url(version, release.asset);
  const response = await fetch(address);
  if (!response.ok) throw new Error(`${address} answered ${response.status}`);
  const archive = new Uint8Array(await response.arrayBuffer());
  const sha256 = new Bun.CryptoHasher("sha256").update(archive).digest("hex");
  if (sha256 !== release.sha256)
    throw new Error(
      `${tool} ${version} has SHA-256 ${sha256}, not the ${release.sha256} its release lists`,
    );
  const folder = join(target, "..");
  mkdirSync(folder, { recursive: true });
  const partial = mkdtempSync(join(folder, ".partial-"));
  try {
    const inside = member?.(release.asset) ?? tool;
    const untar = Bun.spawnSync(["tar", "-xzf", "-", "-C", partial, inside], { stdin: archive });
    if (untar.exitCode !== 0)
      throw new Error(`tar refused ${tool} ${version}: ${untar.stderr.toString()}`);
    chmodSync(join(partial, inside), 0o755);
    renameSync(join(partial, inside), target);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
  return target;
}

export function binary(tool: Tool, root = ROOT): string {
  const target = binaryPath(tool, root);
  if (!existsSync(target))
    throw new Error(
      `${tool} ${RELEASES[tool].version} is not installed: run bun install, or bun packages/tooling/pinned-release.ts --install`,
    );
  return target;
}

if (import.meta.main && process.argv.includes("--install"))
  for (const tool of Object.keys(RELEASES) as Tool[])
    console.log(`${tool} ${RELEASES[tool].version}: ${await install(tool)}`);
