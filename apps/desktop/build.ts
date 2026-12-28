import { cp } from "node:fs/promises";
import { join } from "node:path";
import { noticesOf } from "@app/tooling/notices";

/** The app's own code, in `dist`: what Electron loads and what a package holds. */
const src = (name: string) => join(import.meta.dir, "src", name);
const dist = (name: string) => join(import.meta.dir, "dist", name);

await Bun.build({
  entrypoints: [src("main.ts")],
  outdir: dist(""),
  target: "node",
  external: ["electron"],
});
for (const place of ["shell", "pages"])
  await Bun.build({
    entrypoints: [src(`${place}/preload.ts`)],
    outdir: dist(place),
    target: "node",
    // A sandboxed preload is no module.
    format: "cjs",
    naming: "[name].cjs",
    external: ["electron"],
  });
await Bun.build({ entrypoints: [src("shell/shell.ts")], outdir: dist("shell"), target: "browser" });
for (const name of ["shell/index.html", "shell/shell.css"]) await cp(src(name), dist(name));
await cp(join(import.meta.dir, "../../packages/tooling/cursors.css"), dist("shell/cursors.css"));
// Beside the code they speak of; the packager adds Electron's and Chromium's.
await Bun.write(dist("licences.txt"), noticesOf([import.meta.dir]));
