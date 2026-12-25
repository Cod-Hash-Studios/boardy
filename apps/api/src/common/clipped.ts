/**
 * A text told in a sentence and never whole, for one that has no length of its own: `most` signs with
 * its « … ». An emoji stands on two of them, and one cut between is no text a client may send on.
 */
export const clipped = (text: string, most = 80) =>
  text.length > most ? `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : text;
