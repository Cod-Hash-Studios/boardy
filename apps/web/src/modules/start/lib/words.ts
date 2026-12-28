import { LIMITS } from "@app/types";
import { LOCAL_RUN_LIMITS } from "@app/types/modules/agents/local";
import type { StartReference } from "@app/types/modules/start/dto";
import type { LibraryPicture } from "@/components/references/picture";
import { wordsWithNotes } from "@/lib/agent-words";

/**
 * What the agent is sent: the person's words as they wrote them, then what goes with them on the
 * board, each with what it does best, for the agent to take what serves. In English, for it alone.
 */
export function wordsForAgent(
  words: string,
  references: readonly StartReference[],
  library: readonly LibraryPicture[],
): string {
  let real = false;
  const lines = references.flatMap((one) => {
    if (one.kind === "link") return [];
    if (one.kind === "image") return [`- "${one.name}": an image of the person's own.`];
    const picture = library.find(({ id }) => id === one.picture);
    if (!picture) return [];
    const { credit, id, title, keep } = picture;
    real ||= credit !== undefined;
    const named = credit ? `${credit.site} (${credit.url}, reference "${id}")` : title;
    return [`- ${named}: what it does best is ${keep.map(({ label }) => label).join(", ")}.`];
  });
  const notes = [
    ...(lines.length > 0
      ? [
          `The pictures in the board's "References" section are what they like. They did not say what in them: see for yourself what serves this work, and take that alone.\n${lines.join("\n")}`,
        ]
      : []),
    ...(real
      ? [
          "Open each reference by its id with the references tool: its recipe says how it is made. Never take its words, its brand or its images.",
        ]
      : []),
    ...(pagesOf(words, references).length > 0
      ? [
          "Read the pages they gave or named too: their own site for what it says, the others for what they like in them.",
        ]
      : []),
  ].join("\n\n");
  return wordsWithNotes(words, notes, LOCAL_RUN_LIMITS.words);
}

/** Endings of files, that a sentence may hold and no site has. */
const FILES = /\.(?:html?|css|jsx?|tsx?|json|md|pdf|png|jpe?g|webp|gif|svg|mp4|zip|txt)$/i;

/** The sites a sentence names, "my site example.com" as "https://example.com/shop": never an email's. */
export function sitesIn(words: string): string[] {
  const named = words.matchAll(
    /(?<![\w@.-])(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24})(\/[^\s,;)"'»]*)?(?![\w@-])/gi,
  );
  const sites = [...named].flatMap(([, host = "", path = ""]) => {
    if (FILES.test(host)) return [];
    const url = URL.parse(`https://${host}${path.replace(/[.!?:]+$/, "")}`);
    return url ? [url.href] : [];
  });
  return [...new Set(sites)];
}

/** Every page the agent may open: those pasted, then the sites the person's own words name. */
export function pagesOf(words: string, references: readonly StartReference[]): string[] {
  const pasted = references.flatMap((one) => (one.kind === "link" ? [one.url] : []));
  return [...new Set([...pasted, ...sitesIn(words)])].slice(0, LOCAL_RUN_LIMITS.links);
}

/** What the person tells the AI they linked themselves (STA-13), to paste after its address. */
export const sentenceFor = (board: string, words: string, hasReferences: boolean): string =>
  [
    `Draw this on my Boardy board "${board}": ${words}`,
    ...(hasReferences ? [`What I like is in its "References" section.`] : []),
    "Ask me what you miss before you draw.",
  ].join("\n");

/** What the person answered, under what they were asked, then what they added. */
export function answersForAgent(
  answers: readonly { ask: string; said: readonly string[] }[],
  more: string,
): string {
  const lines = answers.flatMap(({ ask, said }) =>
    said.length > 0 ? [`- ${ask} ${said.join(" ; ")}`] : [],
  );
  return [
    ...(lines.length > 0 ? [`You asked, and they answered:\n${lines.join("\n")}`] : []),
    ...(more.trim() ? [`They add: ${more.trim()}`] : []),
  ].join("\n\n");
}

/**
 * What to call who signed in by email alone (STA-02), until they say otherwise in their account:
 * "camille.roux@example.com" is Camille Roux.
 */
export function nameFromEmail(email: string): string {
  const [local = ""] = (email.split("@")[0] ?? "").split("+");
  const name = local
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .map((word) => word.charAt(0).toLocaleUpperCase() + word.slice(1))
    .join(" ")
    .slice(0, LIMITS.personName);
  return name.length >= LIMITS.personNameMin ? name : "Someone new";
}

/** "example.com", the name a pasted address goes by. */
export function siteOf(url: string): string {
  return URL.parse(url)?.hostname.replace(/^www\./, "") ?? url;
}
