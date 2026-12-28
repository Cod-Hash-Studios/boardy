/**
 * What an agent is asked: the person's own words, then what the page adds for it alone, in English.
 * One line stands between the two, so that a conversation shown again holds the person's words only.
 */
const FOR_AGENT = "\n\n(For the agent.)\n";

/** `most` is kept by cutting the person's words: what they point at is what "this" means in them. */
export function wordsWithNotes(words: string, notes: string, most: number): string {
  if (!notes) return words.slice(0, most);
  const told = `${FOR_AGENT}${notes}`;
  return `${words.slice(0, Math.max(0, most - told.length))}${told}`.slice(0, most);
}

export const personsWords = (asked: string): string => asked.split(FOR_AGENT)[0] ?? asked;
