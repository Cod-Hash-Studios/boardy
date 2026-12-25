import type { BoardTextMark } from "./dto";

/** Whether the unit at `index` is the second half of a character written in two. */
const splits = (text: string, index: number) => /[\uDC00-\uDFFF]/.test(text.charAt(index));

/**
 * The marks of a text once its words changed under who does not know them (decision 0036): what
 * stands before the change and after it keeps its own, a mark over the whole change covers what
 * replaced it, and one inside it is gone. In order, none over another and inside `after`, as `marks`
 * were in `before`.
 */
export function marksAfter(
  before: string,
  after: string,
  marks: readonly BoardTextMark[],
): BoardTextMark[] {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start++;
  if (splits(before, start) || splits(after, start)) start--;
  let same = 0;
  while (same < shorter - start && before.at(-1 - same) === after.at(-1 - same)) same++;
  if (same > 0 && splits(before, before.length - same)) same--;
  const end = before.length - same;
  const by = after.length - before.length;
  return marks.flatMap((mark) => {
    const from = mark.from >= end ? mark.from + by : mark.from <= start ? mark.from : end + by;
    const to = mark.to <= start ? mark.to : mark.to >= end ? mark.to + by : start;
    return from < to ? [{ ...mark, from, to }] : [];
  });
}
