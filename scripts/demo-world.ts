/** Reads `docs/demo-world.md`, where each section a seed reads holds one fenced `json` block. */

import { existsSync, readFileSync } from "node:fs";
import { ROOT } from "@app/tooling/lib";
import { fencedBlocks, headings, section } from "./markdown";

export const DEMO_WORLD = "docs/demo-world.md";

export class DemoWorldError extends Error {}

export function demoWorldPage(): string {
  const path = `${ROOT}/${DEMO_WORLD}`;
  if (!existsSync(path)) throw new DemoWorldError(`${DEMO_WORLD} is missing`);
  return readFileSync(path, "utf8");
}

/** Reads the block in the section's own text, before any subsection, and refuses anything but exactly one. */
export function demoDataIn(page: string, name: string): unknown {
  const refuse = (why: string) => new DemoWorldError(`${DEMO_WORLD}, section "${name}": ${why}`);
  const text = section(page, name, { subsections: false });
  if (text === null) throw refuse("no such section");
  const blocks = fencedBlocks(text, "json");
  if (blocks.length === 0) throw refuse("holds no json block");
  if (blocks.length > 1) throw refuse(`holds ${blocks.length} json blocks, one is read`);
  try {
    return JSON.parse(blocks[0] as string);
  } catch (error) {
    throw refuse(`its json block does not parse: ${(error as Error).message}`);
  }
}

export const demoData = (name: string): unknown => demoDataIn(demoWorldPage(), name);

export const demoSections = (page: string): string[] =>
  headings(page)
    .map(({ text }) => text)
    .filter(
      (name) => fencedBlocks(section(page, name, { subsections: false }) ?? "", "json").length > 0,
    );
