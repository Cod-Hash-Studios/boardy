import IDENTITY from "@app/types/identity" with { type: "json" };

/**
 * The version of each system's app to download, written once its signed packages are online
 * (docs/desktop.md, "The download page"). A system with none is said to come later.
 */
export const DESKTOP_RELEASE: { mac: string; windows: string | null } = {
  mac: "0.1.0",
  windows: null,
};

/** The packages' addresses, as the packager names them. Check: `tests/desktop-paths.test.ts`. */
export function desktopPackages(version: string) {
  const at = (system: string) => `/desktop-app/${IDENTITY.name}-${version}-${system}`;
  return {
    mac: { arm64: at("mac-arm64.dmg"), x64: at("mac-x64.dmg") },
    windows: { arm64: at("win-arm64.exe"), x64: at("win-x64.exe") },
  };
}

/** Where the packages are kept. An installed app only knows `/desktop-app/`. */
const RELEASES = "https://github.com/Cod-Hash-Studios/boardy-app/releases";

/** `/desktop-app/`: a system's feed is the last release's, a package the release's of its version. */
export const DESKTOP_REDIRECTS = [
  {
    source: "/desktop-app/:feed(latest[a-z-]{0,20}\\.yml)",
    destination: `${RELEASES}/latest/download/:feed`,
    permanent: false,
  },
  {
    source: `/desktop-app/${IDENTITY.name}-:version(\\d+\\.\\d+\\.\\d+)-:package([a-z0-9.-]{1,60})`,
    destination: `${RELEASES}/download/v:version/${IDENTITY.name}-:version-:package`,
    permanent: false,
  },
];
