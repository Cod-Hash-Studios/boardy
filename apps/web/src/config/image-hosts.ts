/**
 * Hosts a page shows images from, each allowed in the CSP's `img-src`.
 * The image optimizer fetches only from hosts with a `path`, and only under it,
 * so a visitor cannot make the server download other people's files from a shared host.
 */
export interface ImageSource {
  hostname: string;
  /** Where `next/image` may fetch from on this host, such as `/my-bucket/`. */
  path?: string;
}

export const IMAGE_SOURCES: readonly ImageSource[] = [
  // Google account avatars, shown as served.
  { hostname: "*.googleusercontent.com" },
  // GitHub's, for who signed in with it.
  { hostname: "avatars.githubusercontent.com" },
];

export const IMAGE_HOSTS = IMAGE_SOURCES.map((source) => `https://${source.hostname}`);

export const IMAGE_REMOTE_PATTERNS = IMAGE_SOURCES.flatMap((source) =>
  source.path
    ? [{ protocol: "https" as const, hostname: source.hostname, pathname: `${source.path}**` }]
    : [],
);
