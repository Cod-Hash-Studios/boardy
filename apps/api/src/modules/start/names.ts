import { LIMITS } from "@app/types";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";

/** A card's title, not a sentence: past that, the words are cut between two of them. */
const NAME_LENGTH = 40;

/** What is said before the thing itself: "I want to make a…", "Design the…", "Fais-moi une…". */
const OPENING =
  /^(?:(?:i|we)(?:'d| would)? (?:want|need|like)(?: to)? |(?:please|can you) |(?:make|design|build|create|draw|redo)(?: me| us)? )*(?:an?|the|my|our) /i;
const OUVERTURE =
  /^(?:(?:je|j'|on|nous) ?(?:veux|veut|voulons|voudrais|voudrait|aimerais|aimerait) (?:que tu )?(?:me |nous )?|(?:peux-tu|tu peux|stp|merci de) (?:me |nous )?)*(?:(?:re)?(?:fai[st]|faire|crée[rz]?|cree[rz]?|dessine[rz]?|construi[st]|construire)(?:[- ](?:moi|nous))? )*(?:une? |les? |la |l'|mon |ma |mes |notre |nos |des )/i;

/** A site named in the words is what they are about: its name says it better than they do. */
const SITE = /(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?=[/\s,;:!?)]|\.(?:\s|$)|$)/i;

/** What no name ends with once the words after it are cut. */
const DANGLING =
  /(?: (?:an?|the|my|our|of|for|to|with|and|in|on|by|at|from|de|du|des|d'|une?|les?|la|mon|ma|mes|notre|nos|pour|avec|et|en|sur|à|au|aux))+$/i;

/** The project and its board, named after the person's words (STA-04). */
export function nameFromWords(words: string): string {
  const said = words.replace(/\s+/g, " ").trim();
  const site = SITE.exec(said)?.[1]?.toLowerCase();
  if (site && site.length <= NAME_LENGTH) return site;
  const thing =
    said
      .replace(OPENING, "")
      .replace(OUVERTURE, "")
      .split(/[.,;:!?\n]/)[0]
      ?.trim() ?? "";
  let name = "";
  for (const word of thing.split(" ")) {
    const longer = name ? `${name} ${word}` : word;
    if (longer.length > NAME_LENGTH) break;
    name = longer;
  }
  name = name.replace(DANGLING, "") || thing.slice(0, NAME_LENGTH);
  if (name.length < BOARD_LIMITS.nameMin) return "First project";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The organization of who was invited nowhere (STA-01), renamed from its settings. */
export function studioOf(person: string): string {
  const [first = person] = person.trim().split(/\s+/);
  const suffix = "'s studio";
  return `${first.slice(0, LIMITS.organizationName - suffix.length)}${suffix}`;
}
