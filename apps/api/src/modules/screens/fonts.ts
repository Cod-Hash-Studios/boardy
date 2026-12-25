import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The font catalogue the screens' origin serves: copies of open-licensed families (SIL OFL 1.1), each
 * vendored in `apps/api/fonts/<slug>/` with its licence, by `scripts/vendor-fonts.ts`. A screen links
 * `fonts/<slug>.css`; its `@font-face` rules name the `woff2` files beside it. No visitor's address
 * reaches a font host. Every other open family is read from the
 * same source the first time a screen names it, and kept (`./font-mirror.ts`).
 */
export const FONT_FAMILIES: ReadonlyMap<string, string> = new Map([
  ["inter", "Inter"],
  ["geist", "Geist"],
  ["roboto", "Roboto"],
  ["open-sans", "Open Sans"],
  ["lato", "Lato"],
  ["montserrat", "Montserrat"],
  ["poppins", "Poppins"],
  ["source-sans-3", "Source Sans 3"],
  ["nunito", "Nunito"],
  ["dm-sans", "DM Sans"],
  ["space-grotesk", "Space Grotesk"],
  ["ibm-plex-sans", "IBM Plex Sans"],
]);

/** `DM Sans` gives `dm-sans`. */
export function fontSlugOf(family: string): string {
  return family
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Where the catalogue lives on disk: `apps/api/fonts` beside the sources, or `fonts` beside the built
 * image's `dist` (`apps/api/Dockerfile`), whose bundle has no sources' folder.
 */
export const FONTS_DIRECTORY =
  [join(import.meta.dir, "..", "..", "..", "fonts"), join(process.cwd(), "fonts")].find((path) =>
    existsSync(join(path, "inter.css")),
  ) ?? join(process.cwd(), "fonts");

const FILE = /^([a-z0-9-]+)\.css$|^([a-z0-9-]+)\/([a-z0-9.-]+\.woff2)$/;

/** A catalogue file by its path under `fonts/`: `inter.css`, `inter/inter-latin-wght-normal.woff2`. */
export async function catalogueFile(
  path: string,
): Promise<{ bytes: Uint8Array; mediaType: string } | null> {
  const match = FILE.exec(path);
  if (!match) return null;
  const slug = match[1] ?? match[2] ?? "";
  if (!FONT_FAMILIES.has(slug)) return null;
  const file = Bun.file(join(FONTS_DIRECTORY, path));
  if (!(await file.exists())) return null;
  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    mediaType: match[1] ? "text/css; charset=utf-8" : "font/woff2",
  };
}

/** Every file of a catalogue family, for an export that copies the fonts its screens link. */
export async function catalogueFiles(slug: string): Promise<string[]> {
  if (!FONT_FAMILIES.has(slug)) return [];
  const glob = new Bun.Glob("*.woff2");
  const files: string[] = [`${slug}.css`];
  for await (const name of glob.scan(join(FONTS_DIRECTORY, slug))) files.push(`${slug}/${name}`);
  return files.sort();
}
