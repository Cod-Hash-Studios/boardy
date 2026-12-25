/**
 * Vendors the screens' font catalogue (`apps/api/src/modules/screens/fonts.ts`) into `apps/api/fonts/`:
 * for each family, its latin and latin-ext `woff2` files, its licence, and `<slug>.css`, whose
 * `@font-face` rules name the family as a screen writes it (`Inter`, not `Inter Variable`) and its
 * files beside it. Read from the Fontsource packages the root's devDependencies pin, each an
 * open-licensed family (SIL OFL 1.1). Run again after a version bump: `bun scripts/vendor-fonts.ts`.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "apps", "api", "fonts");

/** Slug, family as written, package, and the CSS files of it to take. */
const FAMILIES: [string, string, string, string[]][] = [
  ["inter", "Inter", "@fontsource-variable/inter", ["index.css", "wght-italic.css"]],
  ["geist", "Geist", "@fontsource-variable/geist", ["index.css"]],
  ["roboto", "Roboto", "@fontsource-variable/roboto", ["index.css", "wght-italic.css"]],
  ["open-sans", "Open Sans", "@fontsource-variable/open-sans", ["index.css", "wght-italic.css"]],
  [
    "lato",
    "Lato",
    "@fontsource/lato",
    ["300.css", "400.css", "400-italic.css", "700.css", "900.css"],
  ],
  ["montserrat", "Montserrat", "@fontsource-variable/montserrat", ["index.css", "wght-italic.css"]],
  [
    "poppins",
    "Poppins",
    "@fontsource/poppins",
    ["300.css", "400.css", "400-italic.css", "500.css", "600.css", "700.css", "800.css"],
  ],
  [
    "source-sans-3",
    "Source Sans 3",
    "@fontsource-variable/source-sans-3",
    ["index.css", "wght-italic.css"],
  ],
  ["nunito", "Nunito", "@fontsource-variable/nunito", ["index.css", "wght-italic.css"]],
  ["dm-sans", "DM Sans", "@fontsource-variable/dm-sans", ["index.css", "wght-italic.css"]],
  ["space-grotesk", "Space Grotesk", "@fontsource-variable/space-grotesk", ["index.css"]],
  [
    "ibm-plex-sans",
    "IBM Plex Sans",
    "@fontsource-variable/ibm-plex-sans",
    ["index.css", "wght-italic.css"],
  ],
];

const SUBSETS = /-(latin|latin-ext)-/;

for (const [slug, family, pkg, sheets] of FAMILIES) {
  const from = join(ROOT, "node_modules", pkg);
  const to = join(OUT, slug);
  mkdirSync(to, { recursive: true });
  const rules: string[] = [];
  for (const sheet of sheets) {
    const path = join(from, sheet);
    if (!existsSync(path)) continue;
    for (const block of readFileSync(path, "utf8").split("@font-face").slice(1)) {
      const url = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(block)?.[1];
      if (!url || !SUBSETS.test(url)) continue;
      copyFileSync(join(from, "files", url), join(to, url));
      const rule = block
        .slice(0, block.indexOf("}") + 1)
        .replace(/font-family:[^;]+;/, `font-family: '${family}';`)
        .replace(/url\(\.\/files\/([^)]+)\) format\('[^']+'\)/, `url(${slug}/$1) format('woff2')`);
      rules.push(`@font-face${rule}`);
    }
  }
  if (rules.length === 0) throw new Error(`${pkg}: no latin face found`);
  copyFileSync(join(from, "LICENSE"), join(to, "LICENSE"));
  const version = (
    JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as { version: string }
  ).version;
  writeFileSync(
    join(OUT, `${slug}.css`),
    `/* ${family}, SIL Open Font License 1.1 (${slug}/LICENSE), from ${pkg} ${version}. Link fonts/${slug}.css. */\n${rules.join("\n")}\n`,
  );
  console.info(`${slug}: ${rules.length} faces`);
}
