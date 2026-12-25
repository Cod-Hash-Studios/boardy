import { SECOND } from "@app/utils/time";
import { z } from "zod";
import { fetchWithin, OversizedAnswer, readAtMost, UnansweredError } from "../../common/outbound";

/**
 * Every open family Fontsource packages, the whole of Google Fonts among them, read from the
 * packages' own files as jsDelivr serves npm: the source the vendored catalogue is copied from
 * (`scripts/vendor-fonts.ts`), asked the first time a screen names a family outside it. The address
 * is one host's, built from a slug and a file name of fixed shapes, so nothing a person typed
 * chooses where the request goes; a family's name leaves, never a visitor's address.
 */

const HOST = "https://cdn.jsdelivr.net/npm";
/** The packages' major, whose files' layout is the one read here. */
const MAJOR = 5;
const TIMEOUT_MS = 8 * SECOND;
/** A sheet names a face per subset, a hundred for a CJK family. */
const SHEET_BYTES = 1024 * 1024;
const FILE_BYTES = 4 * 1024 * 1024;

/** `status` 0 when nothing answered in time. */
export interface FontGot {
  status: number;
  bytes: Uint8Array;
}

/** The one act that reaches the network, which a test stands in for. */
export interface FontDoor {
  /** One `GET` of a path under the packages' host, read up to a bound. */
  get: (path: string, maxBytes: number) => Promise<FontGot>;
}

const NOTHING = new Uint8Array();

const network: FontDoor = {
  get: async (path, maxBytes) => {
    try {
      return await fetchWithin(TIMEOUT_MS, `${HOST}/${path}`, undefined, async (response) => ({
        status: response.status,
        bytes:
          response.status === 200
            ? new Uint8Array(await (await readAtMost(maxBytes)(response)).arrayBuffer())
            : NOTHING,
      }));
    } catch (error) {
      if (error instanceof OversizedAnswer) return { status: 413, bytes: NOTHING };
      if (error instanceof UnansweredError) return { status: 0, bytes: NOTHING };
      throw error;
    }
  },
};

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FACE_FILE = /^[a-z0-9-]+\.woff2$/;
/** A static face names its weight, `poppins-latin-400-normal.woff2`; a variable one its axis. */
const STATIC_FACE = /-\d{3,4}-(normal|italic)\.woff2$/;

const METADATA = z.object({
  // Written into a sheet between quotes: a name, never a rule.
  family: z.string().regex(/^[A-Za-z0-9 ]{1,80}$/),
  weights: z.array(z.number().int().min(1).max(1000)).min(1).max(18),
  styles: z.array(z.string()).max(4),
  variable: z.union([z.literal(false), z.record(z.string(), z.unknown())]),
  license: z.object({ type: z.string().regex(/^[A-Za-z0-9 .-]{1,40}$/) }),
});

export interface FontFamily {
  /** As a screen writes it: `Bricolage Grotesque`. */
  family: string;
  /** Its sheet, each face's file named beside it: `url(<slug>/<file>)`. */
  css: string;
  /** The files its sheet names. */
  files: string[];
}

/** `unreached` when the host did not answer: nothing is known, and nothing is to be remembered. */
export type FontFound =
  | ({ kind: "family" } & FontFamily)
  | { kind: "absent" }
  | { kind: "unreached" };

const failed = (got: FontGot) => got.status === 0 || got.status >= 500;

function json(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/**
 * A family by its slug, `bricolage-grotesque`: every face of it, each subset a file the browser
 * asks for only when a page shows its characters. A variable family is one file a style, any
 * weight in it; a static one a file a weight. Each rule is written again from its four values, so
 * nothing else of the answer reaches a screen.
 */
export async function fontsourceFamily(slug: string, door: FontDoor = network): Promise<FontFound> {
  if (!SLUG.test(slug)) return { kind: "absent" };
  const described = await door.get(`@fontsource/${slug}@${MAJOR}/metadata.json`, SHEET_BYTES);
  if (failed(described)) return { kind: "unreached" };
  if (described.status !== 200) return { kind: "absent" };
  const parsed = METADATA.safeParse(json(described.bytes));
  if (!parsed.success) return { kind: "absent" };
  const { family, weights, styles, variable, license } = parsed.data;
  const italic = styles.includes("italic");
  const pkg = variable ? `@fontsource-variable/${slug}` : `@fontsource/${slug}`;
  const sheets = variable
    ? ["index.css", ...(italic ? ["wght-italic.css"] : [])]
    : weights.flatMap((weight) => [`${weight}.css`, ...(italic ? [`${weight}-italic.css`] : [])]);
  const answers = await Promise.all(
    sheets.map((sheet) => door.get(`${pkg}@${MAJOR}/${sheet}`, SHEET_BYTES)),
  );
  if (answers.some(failed)) return { kind: "unreached" };
  const rules: string[] = [];
  const files = new Set<string>();
  for (const answer of answers) {
    // A style its package lacks answers 404: the family has the others.
    if (answer.status !== 200) continue;
    for (const block of new TextDecoder().decode(answer.bytes).split("@font-face").slice(1)) {
      const file = /url\(\.\/files\/([a-z0-9-]+\.woff2)\)/.exec(block)?.[1];
      const weight = /font-weight:\s*(\d{1,4}(?: \d{1,4})?)\s*;/.exec(block)?.[1];
      const range = /unicode-range:\s*([U+0-9A-Fa-f?,\s-]+);/.exec(block)?.[1];
      if (!file?.startsWith(`${slug}-`) || !weight || !range || files.has(file)) continue;
      const style = /font-style:\s*italic/.test(block) ? "italic" : "normal";
      files.add(file);
      rules.push(
        `@font-face{font-family:'${family}';font-style:${style};font-display:swap;font-weight:${weight};src:url(${slug}/${file}) format('woff2');unicode-range:${range.replace(/\s+/g, "")}}`,
      );
    }
  }
  if (rules.length === 0) return { kind: "absent" };
  return {
    kind: "family",
    family,
    css: `/* ${family}, ${license.type}, from ${pkg} ${MAJOR}. Link fonts/${slug}.css. */\n${rules.join("\n")}\n`,
    files: [...files].sort(),
  };
}

const WOFF2 = [0x77, 0x4f, 0x46, 0x32];

/** One face's file, by the name its family's sheet gives it; `null` when the family has none such. */
export async function fontsourceFile(
  slug: string,
  file: string,
  door: FontDoor = network,
): Promise<Uint8Array | "unreached" | null> {
  if (!SLUG.test(slug) || !FACE_FILE.test(file) || !file.startsWith(`${slug}-`)) return null;
  const pkg = STATIC_FACE.test(file) ? "@fontsource" : "@fontsource-variable";
  const got = await door.get(`${pkg}/${slug}@${MAJOR}/files/${file}`, FILE_BYTES);
  if (failed(got)) return "unreached";
  if (got.status !== 200 || !WOFF2.every((byte, at) => got.bytes[at] === byte)) return null;
  return got.bytes;
}
