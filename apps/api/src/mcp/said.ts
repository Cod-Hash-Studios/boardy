import type { CommentDTO } from "@app/types/modules/comments/dto";
import type { ScreenFaultDTO } from "@app/types/modules/screens/dto";
import { clipped } from "../common/clipped";

/**
 * What people wrote, as the connector hands it to an agent: never on a line, nor between quotes,
 * that could pass for the connector's own words (`docs/features/agents/agent-links.md`, AGT-14).
 */

/** Every character a reader may break a line at, a form feed and U+2028 included. */
const BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;
const BREAKS = new RegExp(BREAK, "g");

/** A text on one line, to stand between double quotes: it closes none. */
export const oneLine = (value: string) =>
  value
    .replace(/[\s\u0085]+/g, " ")
    .trim()
    .replaceAll('"', "'");

export const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** `oneLine`, cut to `most`: an address or a value of a file has no length of its own. */
export function short(value: string, most: number): string {
  return clipped(oneLine(value), most);
}

/** An address, a name or a value as a file writes it. */
export const quoted = (value: string) => short(value, 120);

/** The first of many names, and how many more there are; `others` were counted before they came here. */
export function some(all: readonly string[], most: number, others = 0): string {
  const more = Math.max(0, all.length - most) + others;
  return `${all.slice(0, most).join(", ")}${more ? ` and ${more} more` : ""}`;
}

/** What does not hold in a screen: each kind, then the first of what is at fault (BRD-66). */
export const faulted = (faults: readonly ScreenFaultDTO[]): string =>
  faults
    .map(
      ({ kind, named, count }) =>
        `${kind} ${some(
          named.map((words) => `"${oneLine(words)}"`),
          named.length,
          count - named.length,
        )}`,
    )
    .join("; ");

/** A line of a file as it is written, its quotes kept, that a reader breaks nowhere. */
export const unbroken = (line: string) => line.replace(BREAKS, " ");

/** A text of several lines, each behind a bar. */
export const barred = (value: string, indent = "  ") =>
  value.split(BREAK).map((line) => `${indent}| ${line}`);

/**
 * Who speaks, said by the connector from the author's id: a display name is whatever its holder
 * wrote, so it stands after, quoted. `person` is the one the link acts for.
 */
export function speaker(author: CommentDTO["author"], person: string, name = oneLine): string {
  const theirs = author.id === person;
  if (author.agent !== null)
    return `An agent of ${theirs ? "your person" : "someone else"}, "${name(author.agent)}"`;
  if (theirs) return `Your person, "${name(author.name ?? "")}"`;
  return author.name === null ? "Someone else" : `Someone else, "${name(author.name)}"`;
}
