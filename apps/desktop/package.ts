import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Glob } from "bun";
import sharp from "sharp";
import packaging from "./electron-builder.json";
import { releaseOf } from "./src/release";

/**
 * Makes the packages of one system, signed when its keys are in the environment and said unsigned
 * when they are not (docs/desktop.md, "Packages"): `bun run package mac`, `bun run package win`.
 */

const here = (name: string) => join(import.meta.dir, name);
const made = (name: string) => here(`${packaging.directories.output}/${name}`);

/** What `electron-builder` signs with, read from the environment: never a file kept here. */
const KEYS = {
  mac: ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"],
  win: ["AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET"],
} as const;

const UNSIGNED = {
  ...packaging,
  artifactName: packaging.artifactName.replace("-", "-unsigned-"),
  // A Mac with an Apple chip opens no app without at least this signature, which names no one.
  mac: { ...packaging.mac, identity: "-", hardenedRuntime: false, notarize: false },
  win: { ...packaging.win, azureSignOptions: undefined },
  forceCodeSigning: false,
  // Without an address to look at, it is never replaced (`src/release.ts`).
  publish: null,
};

function stop(why: string): never {
  console.error(why);
  process.exit(1);
}

const system = process.argv[2];
if (system !== "mac" && system !== "win") stop("Say which: bun run package mac, or win");
if (system === "mac" && process.platform !== "darwin") stop("A Mac's package is made on a Mac");

const keys: readonly string[] = KEYS[system];
const missing = keys.filter((name) => !process.env[name]);
const signed = missing.length === 0;
if (!signed && missing.length < keys.length)
  stop(`Some of the keys are there, but not ${missing.join(", ")}: set them all, or none`);
if (signed && system === "win" && process.platform !== "win32")
  stop("A signed installer is made on Windows, where Microsoft's signing tool runs");

await rm(made(""), { recursive: true, force: true });
await mkdir(made(""));
const icon = sharp(here("resources/icon.svg"));
await icon.clone().toFile(made("icon-mac.png"));
await icon
  .clone()
  .extract({ left: 100, top: 100, width: 824, height: 824 })
  .toFile(made("icon-win.png"));
await Bun.write(made("config.json"), JSON.stringify(signed ? packaging : UNSIGNED));

/**
 * The other system's keys stay out: Windows would be signed with Apple's certificate. Emptied, not
 * taken out: the packager fills those it does not find from a file, `electron-builder.env`.
 */
const environment = { ...process.env };
for (const name of [...KEYS.mac, ...KEYS.win])
  if (!signed || !keys.includes(name)) environment[name] = "";
const packed = Bun.spawnSync(
  [
    "node",
    here("packaging/node_modules/electron-builder/cli.js"),
    `--${system}`,
    `--config=${made("config.json")}`,
    // Nothing leaves this machine.
    "--publish=never",
  ],
  { cwd: import.meta.dir, env: environment, stdio: ["ignore", "inherit", "inherit"] },
);
if (!packed.success) process.exit(packed.exitCode);

// The app takes an update only from the publisher it was built with, its whole subject compared.
if (signed && system === "win") {
  const { publisherName } = packaging.win.azureSignOptions;
  const [installer = ""] = await Array.fromAsync(new Glob("*.exe").scan(made("")));
  const read = Bun.spawnSync(
    [
      "powershell.exe",
      "-NoProfile",
      "-Command",
      "(Get-AuthenticodeSignature -LiteralPath $env:BOARDY_INSTALLER).SignerCertificate.Subject",
    ],
    { env: { ...process.env, BOARDY_INSTALLER: made(installer) } },
  );
  const subject = read.stdout.toString().trim();
  if (!subject || subject !== publisherName)
    stop(
      `Do not publish these packages: they are signed by « ${subject} », and the app would look for « ${publisherName} ». Write the first in win.azureSignOptions.publisherName of electron-builder.json, then start again`,
    );
}

// Read back in the packages: a build must say of its signature what the app will.
const feeds = await Array.fromAsync(new Glob("**/app-update.yml").scan(made("")));
const platform = system === "mac" ? "darwin" : "win32";
const said = await Promise.all(
  feeds.map(async (file) => releaseOf(await Bun.file(made(file)).text(), platform)),
);
if (signed ? said.length === 0 || said.includes("unsigned") : said.length > 0)
  stop("The packages say of their signature what they are not: do not publish them");
console.log(
  signed
    ? "\nSigned, and never sent anywhere: the packages are in apps/desktop/packaging/dist"
    : `\nUNSIGNED: nothing in ${keys.join(", ")}.\nThe system warns who opens it, and it is never updated. For trying it, not for giving it.`,
);
