import { markElements } from "./edits";
import { LOADS, SHEET_LOADS, SRCSET, withLinkScript, withOwnFonts, withPlayLayer } from "./html";
import { type Finder, patternOf, replaced } from "./markup";
import { resolveParts } from "./parts";
import { inState } from "./states";

/**
 * A screen's package: its page as the screens' origin serves it,
 * each file of that origin named by a placeholder carrying the file's path, never its content. The
 * document then depends on the screen and the parts it includes alone, so a write of an asset or of
 * the variables sheet changes no document; the shell resolves each placeholder, when the page is
 * laid, to the bytes kept on the machine or to the file's signed address of the moment.
 */
export const FILE_PLACEHOLDER = "boardy-file:";

/** A path as a placeholder: nothing a page's quote, parenthesis or space could end early. */
export function placeholderOf(path: string): string {
  return `${FILE_PLACEHOLDER}${encodeURIComponent(path).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )}`;
}

/** A poster, which `LOADS` leaves out since an export copies nothing a poster alone names. */
const POSTER = patternOf(/\bposter\s*=\s*["']([^"']+)["']/gi);

/** An address another site, the page itself or an inline file names: never a file of the origin. */
const ELSEWHERE = /^(?:[a-z][a-z0-9+.-]*:|\/|#|\?)/i;

/** A relative address, read from the file at `from`, as a path from the board's root, or `null`. */
function pathOf(address: string, from: string): { path: string; fragment: string } | null {
  const written = address.trim();
  if (written === "" || ELSEWHERE.test(written)) return null;
  const hash = written.indexOf("#");
  const fragment = hash === -1 ? "" : written.slice(hash);
  const bare = (hash === -1 ? written : written.slice(0, hash)).split("?")[0] ?? "";
  const parts = from.split("/").slice(0, -1);
  for (const segment of bare.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") parts.push(segment);
    else if (parts.pop() === undefined) return null;
  }
  return parts.length === 0 ? null : { path: parts.join("/"), fragment };
}

function packaged(text: string, from: string, finders: readonly Finder[]) {
  const names = new Set<string>();
  const one = (address: string) => {
    const found = pathOf(address, from);
    if (!found) return address;
    names.add(found.path);
    return `${placeholderOf(found.path)}${found.fragment}`;
  };
  let out = text;
  for (const finder of finders) {
    const read = out;
    out = replaced(read, finder(read), (span) => {
      const address = read.slice(span.from, span.to);
      const rewritten =
        finder === SRCSET
          ? address
              .split(",")
              .map((item) =>
                item.replace(/^(\s*)(\S+)/, (_, space: string, url: string) => space + one(url)),
              )
              .join(",")
          : one(address);
      return `${read.slice(span.start, span.from)}${rewritten}${read.slice(span.to, span.end)}`;
    });
  }
  return { text: out, names: [...names] };
}

/** A served page with each file of its own origin as a placeholder, and the paths it names. */
export function packagedDocument(html: string): { html: string; names: string[] } {
  const { text, names } = packaged(html, "index.html", [...LOADS, POSTER]);
  return { html: text, names };
}

/** A sheet of the origin, at `path`, with its own files as placeholders, named from the root. */
export function packagedSheet(css: string, path: string): { css: string; names: string[] } {
  const { text, names } = packaged(css, path, SHEET_LOADS);
  return { css: text, names };
}

/**
 * A screen's file as its page is served, by its address as in its package: its parts in
 * their place, each element marked with its place and the file's SHA-256 on the link script (BRD-50),
 * so a change made by hand names what it read, and its Google Fonts sheets read from its own origin.
 */
export function servedPage(
  html: string,
  parts: ReadonlyMap<string, string>,
  sha256: string,
  /**
   * The state it is laid in (PRO-23), its base unless one it holds is asked for; and whether the
   * player shows it, whose layer is there before the page says it is ready.
   */
  { when = null, play = false }: { when?: string | null; play?: boolean } = {},
): string {
  const page = inState(withOwnFonts(resolveParts(markElements(html), parts)), when);
  return withLinkScript(play ? withPlayLayer(page) : page, sha256);
}
