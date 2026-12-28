import { folded } from "@app/utils/folded";

/** Whether each word of a search is in these, accents and capitals aside, as the API reads them. */
export function holds(words: string, ...texts: string[]): boolean {
  const said = folded(texts.join(" "));
  return folded(words)
    .split(/\s+/)
    .every((word) => said.includes(word));
}
