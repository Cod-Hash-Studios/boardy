/** Past this many comparisons the lines between the first and the last that differ are one change. */
const COMPARED = 4_000_000;

export interface LineChange {
  /** The first line of it now, counted from 1. */
  line: number;
  before: string[];
  after: string[];
}

/** What differs between two texts, line by line; a line only moved sideways is the same. */
export function linesChanged(before: string, after: string): LineChange[] {
  const [was, now] = [before.split("\n"), after.split("\n")];
  const [a, b] = [was.map((line) => line.trim()), now.map((line) => line.trim())];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let [endA, endB] = [a.length, b.length];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const [rows, columns] = [endA - start, endB - start];
  if (rows === 0 && columns === 0) return [];
  if (rows * columns > COMPARED)
    return [{ line: start + 1, before: was.slice(start, endA), after: now.slice(start, endB) }];

  // The longest run of lines both hold, from each pair of places on.
  const width = columns + 1;
  const held = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--)
    for (let j = columns - 1; j >= 0; j--)
      held[i * width + j] =
        a[start + i] === b[start + j]
          ? (held[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(held[(i + 1) * width + j] ?? 0, held[i * width + j + 1] ?? 0);

  const changes: LineChange[] = [];
  let open: LineChange | null = null;
  for (let i = 0, j = 0; i < rows || j < columns; ) {
    if (i < rows && j < columns && a[start + i] === b[start + j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) {
      open = { line: start + j + 1, before: [], after: [] };
      changes.push(open);
    }
    const taken = i < rows ? (held[(i + 1) * width + j] ?? 0) : -1;
    const given = j < columns ? (held[i * width + j + 1] ?? 0) : -1;
    if (taken >= given) open.before.push(was[start + i++] ?? "");
    else open.after.push(now[start + j++] ?? "");
  }
  return changes;
}
