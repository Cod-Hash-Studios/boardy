import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { noticesOf } from "@app/tooling/notices";
import product from "../package.json";
import cli from "../packages/cli/package.json";

/**
 * The `boardy` command as npm would hold it: one JavaScript file with the workspace's code in it,
 * and a manifest that depends on nothing. It writes a folder and publishes nothing: publishing is
 * the owner's act. Until the product has a licence, the manifest is private, which
 * npm refuses to publish.
 */
const ROOT = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(ROOT, "packages/cli/dist"));

const built = await Bun.build({
  entrypoints: [join(ROOT, "packages/cli/src/main.ts")],
  target: "node",
  naming: "boardy.js",
  outdir: out,
});
if (!built.success) throw new AggregateError(built.logs, "the CLI does not build");

const { name, version, description, type, engines } = cli;
const license = "license" in product ? String(product.license) : undefined;
const terms = join(ROOT, "LICENSE");
const licensed = license !== undefined && existsSync(terms);
mkdirSync(out, { recursive: true });
if (licensed) copyFileSync(terms, join(out, "LICENSE"));
writeFileSync(
  join(out, "package.json"),
  `${JSON.stringify(
    {
      name,
      version,
      description,
      ...(licensed ? { license } : { license: "UNLICENSED", private: true }),
      type,
      bin: { boardy: "boardy.js" },
      files: ["boardy.js", "LICENCES.txt"],
      engines,
    },
    null,
    2,
  )}\n`,
);
// The code built into the file is other people's too.
writeFileSync(join(out, "LICENCES.txt"), noticesOf([join(ROOT, "packages/cli")]));
writeFileSync(
  join(out, "README.md"),
  `# boardy

${description}

\`\`\`
npx boardy relier <tableau> [dossier] --api <adresse>
\`\`\`

La commande complète, avec l'adresse de ton tableau, se copie depuis ses réglages. Node ${engines.node.replace(">=", "")} ou plus récent.
`,
);
process.stdout.write(`${out}\n`);
