/**
 * oasdiff judges what a change of `/api/v1` breaks for a client already
 * deployed. It is a Go binary, fetched at its pinned release by `bun install`.
 *
 * Around it we add what oasdiff cannot know: prose stripped because it
 * changes no client, open enums marked as extensible, stricter `LEVELS`, and
 * enum additions allowed before the first release.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./lib";
import { binary } from "./pinned-release";

export const DOCUMENT_FILE = "packages/types/api-document.json";

const PROSE = new Set(["description", "summary", "example", "examples", "externalDocs"]);

/** Objects whose keys are names, never keywords, so `description` there is a real field. */
const NAMED = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "schemas",
  "paths",
  "responses",
  "headers",
  "content",
  "securitySchemes",
]);

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** oasdiff reads `x-extensible-enum` as an enum a server may grow. */
function plain(node: Json, named = false): Json {
  if (Array.isArray(node)) return node.map((item) => plain(item));
  if (node === null || typeof node !== "object") return node;
  const out: { [key: string]: Json } = {};
  for (const [key, value] of Object.entries(node)) {
    if (!named && PROSE.has(key)) continue;
    out[key] = plain(value, !named && NAMED.has(key));
  }
  if (!named && out["x-open-enum"] === true && Array.isArray(out.enum)) {
    out["x-extensible-enum"] = out.enum;
    delete out.enum;
  }
  return out;
}

/**
 * A cookie's name is the product's (`@app/types/identity`), which only a rename changes, signing
 * everyone out on purpose, so the record holds no product's name.
 */
function unnamedCookies(document: Record<string, Json>): Record<string, Json> {
  const components = document.components;
  if (!components || typeof components !== "object" || Array.isArray(components)) return document;
  const schemes = components.securitySchemes;
  if (!schemes || typeof schemes !== "object" || Array.isArray(schemes)) return document;
  const unnamed = Object.fromEntries(
    Object.entries(schemes).map(([key, scheme]) => {
      if (!scheme || typeof scheme !== "object" || Array.isArray(scheme) || scheme.in !== "cookie")
        return [key, scheme];
      const { name: _name, ...rest } = scheme;
      return [key, rest];
    }),
  );
  return { ...document, components: { ...components, securitySchemes: unnamed } };
}

export function recorded(document: Readonly<Record<string, unknown>>): Record<string, Json> {
  const { info: _info, servers: _servers, tags: _tags, ...rest } = document;
  return unnamedCookies(plain(rest as Json) as Record<string, Json>);
}

/** Rules oasdiff only warns of that still break a client here. */
const LEVELS = [
  "request-property-removed ERR",
  "request-parameter-removed ERR",
  "response-optional-property-removed ERR",
  "optional-response-header-removed ERR",
];

/** Before the first release no deployed client switches over a response enum. */
const UNRELEASED = ["response-property-enum-value-added INFO"];

interface Finding {
  id: string;
  text: string;
  level: number;
  operation?: string;
  path?: string;
}

const ERR = 3;

/** Pass `widenedEnums: false` before the first release. */
export function documentBreaks(
  before: unknown,
  after: unknown,
  { widenedEnums = true, root = ROOT }: { widenedEnums?: boolean; root?: string } = {},
): string[] {
  const folder = mkdtempSync(join(tmpdir(), "oasdiff-"));
  try {
    const write = (name: string, text: string) => {
      const path = join(folder, name);
      writeFileSync(path, text);
      return path;
    };
    const ran = Bun.spawnSync([
      binary("oasdiff", root),
      "breaking",
      write("before.json", JSON.stringify(before)),
      write("after.json", JSON.stringify(after)),
      "--format",
      "json",
      "--severity-levels",
      write("levels.txt", [...LEVELS, ...(widenedEnums ? [] : UNRELEASED)].join("\n")),
    ]);
    if (ran.exitCode !== 0) throw new Error(`oasdiff failed: ${ran.stderr.toString().trim()}`);
    const findings = JSON.parse(ran.stdout.toString() || "[]") as Finding[];
    return findings
      .filter((finding) => finding.level >= ERR)
      .map((finding) => {
        const where = finding.operation ? `${finding.operation} ${finding.path}` : "the document";
        return `${where}: ${finding.text} [${finding.id}]`;
      });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
