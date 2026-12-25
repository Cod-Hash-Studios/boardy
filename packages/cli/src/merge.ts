/** What a version changed of the text it was made from: the lines `from` to `to` became `lines`. */
interface Change {
  from: number;
  to: number;
  lines: string[];
  was: string[];
}

/** One stretch, from the first line that differs to the last: nothing outside it was touched. */
function changeOf(base: readonly string[], text: readonly string[]): Change {
  const most = Math.min(base.length, text.length);
  let from = 0;
  while (from < most && base[from] === text[from]) from += 1;
  let same = 0;
  while (same < most - from && base.at(-1 - same) === text.at(-1 - same)) same += 1;
  const to = base.length - same;
  return { from, to, lines: text.slice(from, text.length - same), was: base.slice(from, to) };
}

const linesOf = ({ lines, was }: Change) => [...lines, ...was];

/** The variables a stretch writes, or wrote before. */
const namesOf = (change: Change) =>
  linesOf(change)
    .join("\n")
    .split(/[;{}/]/)
    .flatMap((piece) => /^\s*(--[^\s:]+)\s*:/.exec(piece)?.[1] ?? []);

/** A line of a sheet that stands anywhere in its block: a variable, a comment, nothing. */
const ALONE = /^\s*(?:--[^\s:]+\s*:[^;{}]*;\s*)?(?:\/\*.*\*\/\s*)?$/;

/**
 * Two versions of one file made from the same text, put together when nothing one changed can bear on
 * what the other did: two stretches with an untouched line between them. A sheet's variables hold by
 * name, so those both added at one place are kept, and one both wrote is left to a person. `null`:
 * they are not put together.
 */
export function merged(
  kind: "part" | "variables",
  base: string,
  mine: string,
  theirs: string,
): string | null {
  const lines = base.split("\n");
  const here = changeOf(lines, mine.split("\n"));
  const there = changeOf(lines, theirs.split("\n"));
  const [first, second] = here.from < there.from ? [here, there] : [there, here];
  if (first.to > second.from) return null;
  if (kind === "variables") {
    const named = new Set(namesOf(here));
    if (namesOf(there).some((name) => named.has(name))) return null;
  }
  if (first.to === second.from) {
    const free = (change: Change) => linesOf(change).every((line) => ALONE.test(line));
    if (kind === "part" || !free(here) || !free(there)) return null;
  }
  return [
    ...lines.slice(0, first.from),
    ...first.lines,
    ...lines.slice(first.to, second.from),
    ...second.lines,
    ...lines.slice(second.to),
  ].join("\n");
}
