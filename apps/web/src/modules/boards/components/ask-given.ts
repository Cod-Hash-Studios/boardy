import { LOCAL_RUN_LIMITS } from "@app/types/modules/agents/local";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import { REFERENCES_SECTION } from "@app/types/modules/library/pinned";
import { wordsWithNotes } from "@/lib/agent-words";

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
  const notes = lines.length > 0 ? `With this go:\n${lines.join("\n")}` : "";
  return wordsWithNotes(words, notes, LOCAL_RUN_LIMITS.words);
}

const percent = (share: number) => `${Math.round(share * 100)} %`;

/** A remark given to the agent (CMT-04): its last words, then where it stands and what came before. */
export function wordsOfRemark({ comments, screen, element, x, y }: ThreadDTO, path?: string) {
  const said = comments.at(-1)?.body ?? "";
  const about = element && !element.lost ? `, on its ${element.kind} "${element.words}"` : "";
  const before = comments
    .slice(0, -1)
    .map((one) => `- ${one.author.agent ?? one.author.name ?? "Someone"}: ${one.body}`);
  const notes = [
    `This is a remark pinned on the screen "${screen.title}"${path ? ` (${path})` : ""}${about}, ${percent(x)} across and ${percent(y)} down.`,
    ...(before.length > 0 ? ["Said before it in the thread:", ...before] : []),
  ].join("\n");
  return wordsWithNotes(said, notes, LOCAL_RUN_LIMITS.words);
}
