import { LOCAL_RUN_LIMITS } from "@app/types/modules/agents/local";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import { REFERENCES_SECTION } from "@app/types/modules/library/pinned";

/** What goes with a sentence to the agent of this machine (ASK-01). */
export type Given =
  | { readonly kind: "reference"; readonly id: string; readonly card: LibraryCardDTO }
  /** An image of theirs, put on the board where an agent looks first. */
  | { readonly kind: "image"; readonly id: string; readonly name: string; readonly src: string }
  | { readonly kind: "link"; readonly id: string; readonly url: string };

/** A link past them would be refused with the whole sentence. */
export const GIVEN_MOST = LOCAL_RUN_LIMITS.links;

export const linksOf = (given: readonly Given[]): string[] =>
  given.flatMap((one) => (one.kind === "link" ? [one.url] : []));

/** "example.com", the name an address goes by. */
export const siteOf = (url: string): string =>
  URL.parse(url)?.hostname.replace(/^www\./, "") ?? url;

/** The address typed, its https left out or not; `null` for words, or for another scheme. */
export function addressOf(typed: string): string | null {
  const words = typed.trim();
  if (/\s/.test(words) || !words.includes(".")) return null;
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(words) ? words : `https://${words}`);
  return url?.protocol === "https:" && /\.[a-z]{2,}$/i.test(url.hostname) ? url.href : null;
}

/** What the agent is sent: the person's words, then what they point at. In English, for it alone. */
export function wordsWith(words: string, given: readonly Given[]): string {
  const lines = given.flatMap((one) => {
    if (one.kind === "link") return [];
    if (one.kind === "image")
      return [
        `- "${one.name}": an image of theirs, in the section "${REFERENCES_SECTION}" of the board.`,
      ];
    const { site, url, id } = one.card;
    return [
      `- ${site} (${url}): a reference they like. Open it with the references tool by its id, "${id}", and follow its recipe; never take its words, its brand or its images.`,
    ];
  });
  if (lines.length === 0) return words;
  const told = `With this go:\n${lines.join("\n")}`;
  // The person's words give way last: what they point at is what "this" means in them.
  return `${words.slice(0, LOCAL_RUN_LIMITS.words - told.length - 2)}\n\n${told}`;
}
