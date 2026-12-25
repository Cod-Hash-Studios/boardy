import { afterAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import { scratchDirectory } from "@app/testing/files";
import { fingerprint } from "../../../src/common/observability";

/**
 * `fingerprint()` groups faults by the first frame under `/src/`. The image
 * runs a bundle, so without its source map every fault would group as one.
 * Built with the build script's own flags and run as the image runs it.
 */
const pkg = (await Bun.file(new URL("../../../package.json", import.meta.url)).json()) as {
  scripts: { build: string };
};
const sourcemap = /--sourcemap=(\w+)/.exec(pkg.scripts.build)?.[1];

// Shared by the file's tests, so it is disposed after them rather than by a scope.
const scratch = await scratchDirectory("fingerprint-bundle-");
afterAll(() => scratch[Symbol.asyncDispose]());
const dir = scratch.path;

describe("a fault's fingerprint in the bundle", () => {
  it("is built with a source map the runtime reads", () => {
    expect(sourcemap).toBe("linked");
  });

  it("tells two throw sites apart, as the sources do", async () => {
    await Bun.write(join(dir, "src/orders.ts"), 'export const order = () => new Error("x");\n');
    await Bun.write(join(dir, "src/users.ts"), 'export const user = () => new Error("x");\n');
    await Bun.write(
      join(dir, "src/main.ts"),
      [
        'import { order } from "./orders";',
        'import { user } from "./users";',
        "console.log(JSON.stringify([order().stack, user().stack]));",
      ].join("\n"),
    );
    const built = await Bun.build({
      entrypoints: [join(dir, "src/main.ts")],
      outdir: join(dir, "dist"),
      target: "bun",
      sourcemap: sourcemap as "linked",
    });
    expect(built.success).toBe(true);

    const run = Bun.spawnSync([process.execPath, join(dir, "dist/main.js")]);
    expect(run.exitCode).toBe(0);
    const stacks = JSON.parse(run.stdout.toString()) as string[];
    const errors = stacks.map((stack) => Object.assign(new Error("x"), { stack }));

    expect(stacks[0]).toContain("/src/orders.ts");
    expect(stacks[1]).toContain("/src/users.ts");
    expect(fingerprint(errors[0])).not.toBe(fingerprint(errors[1]));
  }, 30_000);
});
