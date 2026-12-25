import type { ScreenFaultDTO, ScreenWarningDTO } from "@app/types/modules/screens/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { clipped } from "../../common/clipped";
import { FONT_FAMILIES, fontSlugOf } from "./fonts";
import { attributeOf, cssUrls, type Finder, patternOf, replaced, type Span } from "./markup";
import { pageScript } from "./page-script";
import { componentsIn } from "./parts";
import { PLAY_STYLE, playScript } from "./play-script";
import { POINTERS } from "./pointers";
import { statesIn } from "./states";

/**
 * What a screen's HTML loads, read as text, and what the board adds to it: the screens' origin serves
 * it, the renderer draws it and an export copies it, so all three resolve it here alike.
 */

/**
 * The prototype's links (PRO-02): a click on a link to another screen of the board is handed to the
 * board's player, which opens it; any other link does nothing in the sandbox. And Escape, pressed
 * in a screen used in place on the board, is told to the board, which takes the keyboard back: the
 * page holds it from the first press made in it, and the board hears none of its keys.
 *
 * At a glance, a live screen the board's pointer is over, which the board says (`glance`),
 * hands it a press dragged, its wheels, its pinches and its menu, and the board moves the screen and
 * itself as over a picture. For who reads, or holds the hand, its hovers play. A press on a video,
 * an audio or what the page marks `data-cb-live` (a player of its own, a carousel) is the page's: it
 * plays in place.
 *
 * For who selects (`edit`, BRD-50), it is edited as a design tool's frame: a veil over the page takes
 * the pointer, so nothing in it moves under what is aimed at, and the pointer keeps one look. What a
 * press would select is outlined, and only that: the element under the pointer, a word with its text,
 * a drawing or a button whole, seen from afar what holds a thing too small to be aimed at. A second
 * press goes into it: the caret in its words, to type, select and erase as in any editor, Escape or a
 * press elsewhere keeping them, or the piece itself. The selection shows its parent dashed and its
 * size; Escape climbs to the parent, then to the screen itself, which a press on the page's ground
 * selects too; Enter types in words selected, Delete removes the element selected, and one placed
 * absolutely is dragged. Distances are counted in the window's pixels, the board saying its zoom
 * (`scale`). Each change is handed to the board as an edit naming its place
 * (`data-cb-at`) and the file's SHA-256 (`data-sha`, which the board updates once it wrote).
 * A press whose release was lost is let go as the window is left or the next press comes, so
 * nothing stays dragged. Used in place (`use`), it keeps its wheel while it can scroll and
 * hands the board the rest. Framed, it says it is ready (`boardy:ready`): the board hands no
 * pointer to a page that has not, a page that failed to load would swallow it. Asked (`paint`),
 * it says once it has painted: its still shows in its place until then. Elsewhere, the player, a
 * page opened alone, nothing is handed on. Added when served, its comments and spaces left out, and
 * never stored, so an export carries none.
 */
const READ = new Bun.Transpiler({ loader: "js", minifyWhitespace: true });
export const LINK_SCRIPT = `<script data-boardy="links">${READ.transformSync(`(${pageScript})()`)}</script>`;

/**
 * The product's own pointers inside a screen, as on the board around it: the arrow, a link's hand, a
 * field's bar. Each rule weighs nothing (`:where`), so a pointer the screen draws itself wins; but a
 * button's hand and a video's arrow are the product's whatever the screen says, or the pointer
 * changed look from one element to the next (17/12/2026).
 */
const pointer = (name: keyof typeof POINTERS) => `cursor:var(--boardy-${name},${name})`;
export const CURSOR_STYLE = `<style data-boardy="cursors">:root{${Object.entries(POINTERS)
  .map(([name, drawn]) => `--boardy-${name}:${drawn}`)
  .join(";")}}:where(html){${pointer("default")}}:where(a[href]){${pointer("pointer")}}\
:where(input,textarea){${pointer("text")}}\
button:not(:disabled),[role=button],summary,select,label[for],[onclick]{${pointer("pointer")}!important}\
video,audio,[data-boardy="veil"]{${pointer("default")}!important}</style>`;

const MARKS = new RegExp(
  `<(/?(?:style|script))\\b|<[a-z]|>|\\bcursor\\s*:\\s*(${Object.keys(POINTERS).join("|")})(?=\\s*(?:[;}"'!]|$))`,
  "gi",
);
/**
 * The system's pointer a screen asks for by its name is the product's too. In its sheets and its
 * elements' styles alone: never in its words, which a person may be editing, nor in a script. The
 * text is read once, whatever it leaves unclosed (`./markup.ts`).
 */
function withPointers(html: string): string {
  let within: "words" | "tag" | "style" | "script" = "words";
  return html.replace(MARKS, (mark, block?: string, name?: string) => {
    if (name) {
      const isStyle = within === "tag" || within === "style";
      return isStyle ? pointer(name.toLowerCase() as keyof typeof POINTERS) : mark;
    }
    const opened = block?.toLowerCase();
    if (within === "style" || within === "script") {
      if (opened === `/${within}`) within = "tag";
    } else if (opened === "style" || opened === "script") within = opened;
    else within = mark === ">" ? "words" : "tag";
    return mark;
  });
}

/** How a page's parts are put in their place (`./parts.ts`) and its pointers drawn: raised when the same files serve another page. */
const PARTS_FORMAT = 3;

/**
 * What the board adds to every screen it serves, by its fingerprint: in a screen's address beside
 * its version (`?v=`), so a page a browser keeps for its hour is asked again once a release changes
 * what is added, never shown with the script of the release before.
 */
export const SERVED_TAG = new Bun.CryptoHasher("sha256")
  .update(`${PARTS_FORMAT}${CURSOR_STYLE}${LINK_SCRIPT}`)
  .digest("hex")
  .slice(0, 8);

export function withLinkScript(html: string, sha256?: string): string {
  // The file's SHA-256 on the script, for a change made by hand to name what it read (BRD-50).
  const script =
    sha256 && /^[0-9a-f]{64}$/.test(sha256)
      ? LINK_SCRIPT.replace('data-boardy="links"', `data-boardy="links" data-sha="${sha256}"`)
      : LINK_SCRIPT;
  return atEnd(withPointers(html), `${CURSOR_STYLE}${script}`);
}

/** At the end of a page's body, once all it holds is there. */
function atEnd(html: string, added: string): string {
  const at = html.search(/<\/body\s*>/i);
  return at === -1 ? `${html}${added}` : `${html.slice(0, at)}${added}${html.slice(at)}`;
}

/** What a screen is served with in the prototype's player, and nowhere else (PRO-17). */
const PLAY_LAYER = `${PLAY_STYLE}<script data-boardy="play">${READ.transformSync(`(${playScript})()`)}</script>`;
export const withPlayLayer = (html: string): string => atEnd(html, PLAY_LAYER);

const HREF = /\bhref\s*=\s*["']/gi;
const SRC = /\bsrc\s*=\s*["']/gi;

/** A sheet's own addresses: a CSS `url()`, an `@import`. */
export const SHEET_LOADS: readonly Finder[] = [cssUrls, patternOf(/@import\s+["']([^"']+)["']/gi)];

/** An attribute listing several addresses, each with its width. */
export const SRCSET = patternOf(/\bsrcset\s*=\s*["']([^"']+)["']/gi);

/** An address the HTML loads from: a link's, a script's, an image's, a source's, a CSS `url()` or `@import`. */
export const LOADS: readonly Finder[] = [
  attributeOf({ tag: /<link\b/gi, head: HREF }),
  attributeOf({
    tag: /<(?:script|img|source|video|audio|iframe|embed|input|track)\b/gi,
    head: SRC,
  }),
  SRCSET,
  ...SHEET_LOADS,
];

function loadsOf(html: string): string[] {
  const found: string[] = [];
  for (const finder of LOADS) {
    for (const { from, to } of finder(html)) {
      const value = html.slice(from, to).trim();
      // A `srcset` lists several, each with its width; any other is one address, a `data:` one's comma included.
      const addresses =
        finder === SRCSET
          ? value.split(",").map((item) => item.trim().split(/\s+/)[0] ?? "")
          : [value];
      for (const address of addresses) if (address) found.push(address);
    }
  }
  return found;
}

/**
 * A Google Fonts address's families: `family=Inter:wght@400;700&family=DM+Sans`, or the older
 * `family=Inter:400,700|DM+Sans`. Written in an attribute, its `&` is `&amp;`.
 */
function googleFamilies(address: string): string[] {
  try {
    const plain = address.replace(/&amp;/gi, "&");
    const url = new URL(plain.startsWith("//") ? `https:${plain}` : plain);
    return url.searchParams
      .getAll("family")
      .flatMap((value) => value.split("|"))
      .map((value) => (value.split(":")[0] ?? "").trim())
      .filter((name) => name !== "");
  } catch {
    return [];
  }
}

const GOOGLE_SHEET = "(?:https?:)?//fonts\\.googleapis\\.com/css2?\\?";
const GOOGLE_LINK = attributeOf({
  tag: /<link\b/gi,
  head: HREF,
  value: new RegExp(`${GOOGLE_SHEET}[^"']`, "iy"),
  whole: true,
});
const GOOGLE_IMPORT = new RegExp(
  `@import\\s+(?:url\\(\\s*)?["']?(${GOOGLE_SHEET}[^"')\\s]+)`,
  "gi",
);

/** Each `@import` of a Google Fonts sheet, up to the `;` that ends it. */
function* googleImports(html: string): Iterable<Span> {
  const head = new RegExp(GOOGLE_IMPORT);
  const last = html.lastIndexOf(";");
  for (let match = head.exec(html); match; match = head.exec(html)) {
    const start = match.index;
    const from = head.lastIndex - (match[1] ?? "").length;
    if (last < from) return;
    // The last rule of a file may close on no `;` but one of its address (`wght@400;700`).
    const to = Math.min(head.lastIndex, last);
    const end = html.indexOf(";", to) + 1;
    yield { start, from, to, end };
    head.lastIndex = end;
  }
}

/**
 * A screen served with its Google Fonts sheets read from this origin: the `<link>` or `@import` a
 * person pastes from Google names families, each of which is `fonts/<slug>.css` here, so the page
 * shows them and no visitor's address reaches Google. The file itself is left as it was written.
 */
export function withOwnFonts(html: string): string {
  const own = (address: string, one: (slug: string) => string) =>
    [...new Set(googleFamilies(address).map(fontSlugOf))].filter(Boolean).map(one).join("");
  const linked = replaced(html, GOOGLE_LINK(html), ({ start, from, to, end }) => {
    const sheets = own(html.slice(from, to), (slug) => {
      return `<link rel="stylesheet" href="fonts/${slug}.css">`;
    });
    return sheets || html.slice(start, end);
  });
  return replaced(linked, googleImports(linked), ({ start, from, to, end }) => {
    const rules = own(linked.slice(from, to), (slug) => `@import url("fonts/${slug}.css");`);
    return rules || linked.slice(start, end);
  });
}

/** The families a screen names, by slug: its `fonts/<slug>.css`, and its Google Fonts sheets'. */
export function fontsNamed(html: string): string[] {
  const named = new Set<string>();
  for (const address of loadsOf(html)) {
    const google = /^(https?:)?\/\/fonts\.googleapis\.com\//i.test(address);
    if (google) for (const family of googleFamilies(address)) named.add(fontSlugOf(family));
    const path = address.replace(/^\.\//, "").split(/[?#]/)[0] ?? "";
    if (!google && path.startsWith("fonts/") && path.endsWith(".css"))
      named.add(path.slice("fonts/".length, -".css".length));
  }
  named.delete("");
  return [...named];
}

export interface Loaded {
  /** `assets/<name>` the screen names. */
  assets: string[];
  /** `fonts/<file>` the screen names. */
  fonts: string[];
}

/** What a screen names beside it, which an export copies. */
export function besideOf(html: string): Loaded {
  const assets = new Set<string>();
  const fonts = new Set<string>();
  for (const address of loadsOf(html)) {
    const path = address.replace(/^\.\//, "").split(/[?#]/)[0] ?? "";
    if (path.startsWith("assets/")) assets.add(path);
    else if (path.startsWith("fonts/")) fonts.add(path);
  }
  return { assets: [...assets], fonts: [...fonts] };
}

/** What a file loads of its project: `assets/<name>`, `variables.css` and the parts it uses as components, and the file they were read in. */
export interface Loads {
  sha256: string;
  paths: string[];
  /** The screens its links open, by their paths (PRO-11); absent from a file read before they were. */
  links?: string[];
  /** The states its elements are shown in (PRO-23); absent of a file with none. */
  states?: string[];
}

const LINKS = attributeOf({ tag: /<a\b/gi, head: HREF });
/** A link as the player follows it (`page-script.ts`): a screen of the same board, by its file's name. */
const SCREEN_LINK = /^(?:\.\/)?([a-z0-9][a-z0-9._-]*\.html)(?:[?#]|$)/;

/** The screens a file's links name, in their order; those its scripts make are not in it. */
function linksIn(content: string): string[] {
  const named = new Set<string>();
  for (const { from, to } of LINKS(content)) {
    const path = SCREEN_LINK.exec(content.slice(from, to))?.[1];
    if (path) named.add(path);
  }
  return [...named];
}

const ASSET_NAMED = /\bassets\/([a-z0-9][a-z0-9._-]*\.[a-z0-9]+)/g;

/**
 * Read wider than `besideOf()`: any mention counts, a script's or a `poster`'s included, since what
 * is missed here would be said unused, or left undrawn, while one named for nothing costs a drawing.
 */
export function loadsIn(content: string, sha256: string): Loads {
  const paths = new Set([...content.matchAll(ASSET_NAMED)].map((match) => `assets/${match[1]}`));
  if (content.includes("variables.css")) paths.add("variables.css");
  for (const path of componentsIn(content)) paths.add(path);
  const states = statesIn(content);
  return {
    sha256,
    paths: [...paths],
    links: linksIn(content),
    ...(states.length > 0 && { states }),
  };
}

/** What a row's file loads, `null` while it was not read. */
export const knownLoads = (row: { loads: Loads | null; fileSha256: string }): string[] | null =>
  row.loads?.sha256 === row.fileSha256 ? row.loads.paths : null;

interface Part {
  path: string;
  loads: Loads | null;
  fileSha256: string;
}

/** Of a board's parts, those a file shows by the names it holds: its own, and those their files use. */
export function shownBy(parts: readonly Part[]): (named: readonly string[]) => string[] {
  const uses = new Map(
    parts.map((part) => [
      part.path,
      (knownLoads(part) ?? []).filter((path) => path.startsWith("parts/")),
    ]),
  );
  return (named) => {
    const shown = new Set(named);
    // A set is read to its end as it grows.
    for (const path of shown) for (const used of uses.get(path) ?? []) shown.add(used);
    return [...shown];
  };
}

/** The parts that show some, themselves first; one whose file is not read yet may, so it does. */
export function showing(paths: readonly string[], parts: readonly Part[]): string[] {
  if (paths.length === 0) return [];
  const sought = new Set(paths);
  for (const part of parts) if (knownLoads(part) === null) sought.add(part.path);
  const shown = shownBy(parts);
  const names = parts
    .map((part) => part.path)
    .filter((one) => shown([one]).some((used) => sought.has(used)));
  return [...new Set([...paths, ...names])];
}

/** A frame of another page, which a screen's sandbox does not open. */
const FRAMES = attributeOf({ tag: /<(?:iframe|embed)\b/gi, head: SRC });

/**
 * Each load its origin will refuse, naming the form it takes instead. The write is kept: a warning
 * informs the agent, never refuses it. The project's assets and whether
 * it has a sheet are those of the moment asked: `presentOf()` reads a stored list again later.
 * `absentFonts` are the families named that no source has (`absentFonts()`, `./font-mirror.ts`):
 * any other is served, a Google Fonts sheet's as its own (`withOwnFonts()`).
 */
export function warningsOf(
  html: string,
  assets: ReadonlySet<string>,
  hasSheet: boolean,
  absentFonts: ReadonlySet<string>,
): ScreenWarningDTO[] {
  const found = new Map<string, ScreenWarningDTO>();
  const add = (warning: ScreenWarningDTO) => found.set(JSON.stringify(warning), warning);
  const framed = new Set([...FRAMES(html)].map(({ from, to }) => html.slice(from, to).trim()));
  for (const address of new Set(loadsOf(html))) {
    if (found.size >= SCREEN_LIMITS.warnings) break;
    const lower = address.toLowerCase();
    if (lower.startsWith("data:")) {
      if (address.length > 1024) add({ kind: "data_address" });
      continue;
    }
    const external = /^(https?:)?\/\//.test(lower);
    if (external) {
      let host = "";
      try {
        host = new URL(lower.startsWith("//") ? `https:${address}` : address).host;
      } catch {
        host = address;
      }
      if (host === "fonts.googleapis.com" || host === "fonts.gstatic.com") {
        for (const family of googleFamilies(address)) {
          const slug = fontSlugOf(family);
          if (absentFonts.has(slug)) add({ kind: "font_absent", host, family, slug });
        }
        continue;
      }
      // Any site's file loads over https; a frame of another site does not, nor an http address.
      if (lower.startsWith("http:") || framed.has(address)) add({ kind: "external", host });
      continue;
    }
    const path = address.replace(/^\.\//, "").split(/[?#]/)[0] ?? "";
    if (path.startsWith("assets/") && !assets.has(path.slice("assets/".length))) {
      add({ kind: "asset_missing", path });
    } else if (path === "variables.css" && !hasSheet) {
      add({ kind: "variables_missing" });
    } else if (path.startsWith("fonts/") && path.endsWith(".css")) {
      const slug = path.slice("fonts/".length, -".css".length);
      if (absentFonts.has(slug))
        add({ kind: "font_unknown", path, catalogue: [...FONT_FAMILIES.keys()] });
    }
  }
  return [...found.values()].slice(0, SCREEN_LIMITS.warnings);
}

/**
 * A screen's stored warnings read against the project now: an asset or the sheet that arrived since
 * its write is no longer named. Neither is ever removed, so nothing missing can appear meanwhile.
 */
export function presentOf(
  warnings: readonly ScreenWarningDTO[],
  assets: ReadonlySet<string>,
  hasSheet: boolean,
): ScreenWarningDTO[] {
  return warnings.filter((warning) =>
    warning.kind === "asset_missing"
      ? !assets.has(warning.path.slice("assets/".length))
      : warning.kind !== "variables_missing" || !hasSheet,
  );
}

const address = (text: string) => clipped(text, 120);

/** What does not hold in a screen as the API answers it on it, in English. */
export function faultSentenceOf({ kind, named, count }: ScreenFaultDTO): string {
  // The page's own words: they close none of these quotes.
  const words = named.map((name) => `"${clipped(name, 60).replaceAll('"', "'")}"`).join(", ");
  const those = count > named.length ? `${words} and ${count - named.length} more` : words;
  switch (kind) {
    case "too_wide":
      return `${those}: wider than the frame, so the page scrolls sideways`;
    case "text_unfit":
      return `${those}: cut by its box, or out of it; let the box follow its text`;
    case "texts_overlap":
      return `${those}: texts drawn over one another`;
    case "small_target":
      return `${those}: under 24 px with another target against it; make it 24 px, or give it room`;
    case "link_broken":
      return `${those}: linked, and not a screen of this board; write it, or link another`;
  }
}

/** A warning as the API answers it on a screen, in English. */
export function sentenceOf(warning: ScreenWarningDTO): string {
  switch (warning.kind) {
    case "font_host":
      return warning.font
        ? `${address(warning.host)} is not reached: link fonts/${address(warning.font)}.css`
        : `${address(warning.host)} is not reached: link a family's sheet, fonts/<family>.css, any Google Fonts family by its name in lowercase (fonts/dm-sans.css)`;
    case "font_absent":
      return `${address(warning.family)} is no family Google Fonts has: send its woff2 as assets/${address(warning.slug)}.woff2 and declare it with @font-face`;
    case "external":
      return `${address(warning.host)} is not loaded: a screen loads another site's files over https alone, and opens no frame of another page (an embed, a player); link the file itself, or send it as assets/<name>`;
    case "data_address":
      return "a data: address costs its bytes in tokens on every read: send the file as assets/<name> and name it so";
    case "font_unknown":
      return `${address(warning.path)} names no family Google Fonts has: a family is linked by its name in lowercase, its spaces dashes (fonts/dm-sans.css); another font is sent as assets/<name>.woff2 and declared with @font-face`;
    case "asset_missing":
      return `${address(warning.path)} is not in the project: send it as ${address(warning.path)}`;
    case "variables_missing":
      return "variables.css is linked but the project has no variables sheet yet: send it";
    case "viewport_bound":
      return "a block is sized by the viewport's height (vh) and an element is fixed: drawn whole at the device's height, the fixed element stands on the first screen, not at the page's foot; size the block by its content to draw it there";
    case "scrolls_inside":
      return "a block scrolls inside the page, not the document: drawn at its frame, what it hides is cut; let the document scroll";
    case "past_height":
      return `the page is past ${warning.max} px: drawn cut there; split it into screens`;
  }
}
