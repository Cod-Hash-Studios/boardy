import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { scratchDirectory } from "@app/testing/files";
import { LIBRARY_HOME } from "../../src/modules/library/catalogue";

/** A WebP of one pixel. */
const PIXEL = Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64");

const area = { x: 5, y: 10, w: 50, h: 40 };
const entry = (id: string, more: Record<string, unknown>) => ({
  id,
  title: `The page of ${id}`,
  site: id.charAt(0).toUpperCase() + id.slice(1),
  url: `https://${id}.example`,
  seen: "2026-12-01",
  kinds: ["site"],
  types: ["landing"],
  device: "computer",
  for: ["saas"],
  style: ["white", "plain"],
  colours: ["#ffffff", "#101010", "#1f5fe0"],
  type: "Inter for everything",
  width: 1200,
  height: 750,
  keep: [
    { id: "title", label: "the title", area },
    { id: "blue", label: "the blue", swatch: "#1f5fe0" },
  ],
  recipe: `One title of ${id}, 64 px, 72 px of margin.`,
  ...more,
});

/** Three references of ours to test on: the real library is the hosted service's, and may be absent. */
export const PLANTED = [
  entry("armoire", { for: ["design object", "home"], colours: ["#8a5a33", "#f4ead8", "#101010"] }),
  entry("bistrot", { for: ["restaurant"], by: "Studio Nord", kinds: ["site", "brand"] }),
  entry("carnet", {
    for: ["mobile app", "notes"],
    kinds: ["site", "app"],
    types: ["list", "detail"],
    device: "phone",
    width: 780,
    height: 1688,
  }),
];

/** The library read from a folder of its own while the test runs: the planted one, or none. */
export async function plantedLibrary(entries: readonly { id: string }[] | null = PLANTED) {
  const { directory } = LIBRARY_HOME;
  const scratch = await scratchDirectory("library-");
  if (entries) {
    await mkdir(join(scratch.path, "images"));
    await Bun.write(join(scratch.path, "catalogue.json"), JSON.stringify(entries));
    // Each its own bytes, after the picture's end, where no reader looks.
    for (const { id } of entries)
      for (const size of ["", "-640", "-320", ...(id === "carnet" ? ["-phone"] : [])])
        await Bun.write(
          join(scratch.path, "images", `${id}${size}.webp`),
          Buffer.concat([PIXEL, Buffer.from(`${id}${size}`)]),
        );
  }
  LIBRARY_HOME.directory = scratch.path;
  return {
    async [Symbol.asyncDispose]() {
      LIBRARY_HOME.directory = directory;
      await scratch[Symbol.asyncDispose]();
    },
  };
}
