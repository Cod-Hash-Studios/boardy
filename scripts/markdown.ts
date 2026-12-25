/**
 * The one reader of the repository's Markdown. It reads ATX headings and fences only, not CommonMark whole.
 * A line inside a fence is never a heading.
 */

export interface Heading {
  level: number;
  /** Its text, its code marks dropped: `` ## `People` `` is `People`. */
  text: string;
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([^`\s]*)/;

function linesOf(text: string): { line: string; fenced: boolean }[] {
  const out: { line: string; fenced: boolean }[] = [];
  let open: string | null = null;
  for (const line of text.split("\n")) {
    const fence = line.match(FENCE)?.[1];
    if (open === null && fence) {
      open = fence;
      out.push({ line, fenced: true });
    } else if (open !== null) {
      const closes =
        fence !== undefined &&
        fence[0] === open[0] &&
        fence.length >= open.length &&
        line.trim() === fence;
      out.push({ line, fenced: true });
      if (closes) open = null;
    } else out.push({ line, fenced: false });
  }
  return out;
}

const headingOf = (line: string): Heading | null => {
  const hit = line.match(HEADING);
  return hit
    ? { level: (hit[1] as string).length, text: (hit[2] as string).replaceAll("`", "") }
    : null;
};

export function headings(markdown: string): Heading[] {
  return linesOf(markdown).flatMap(({ line, fenced }) => {
    const heading = fenced ? null : headingOf(line);
    return heading ? [heading] : [];
  });
}

/** With `subsections` false, it stops at the next heading of any level. */
export function section(
  markdown: string,
  name: string,
  { subsections = true }: { subsections?: boolean } = {},
): string | null {
  const all = linesOf(markdown);
  let start = -1;
  let level = 0;
  for (const [index, { line, fenced }] of all.entries()) {
    const heading = fenced ? null : headingOf(line);
    if (!heading) continue;
    if (start === -1) {
      if (heading.text === name) {
        start = index + 1;
        level = heading.level;
      }
    } else if (heading.level <= level || !subsections)
      return all
        .slice(start, index)
        .map(({ line: kept }) => kept)
        .join("\n");
  }
  return start === -1
    ? null
    : all
        .slice(start)
        .map(({ line }) => line)
        .join("\n");
}

export function fencedBlocks(markdown: string, language: string): string[] {
  const blocks: string[] = [];
  let open: { fence: string; language: string; lines: string[] } | null = null;
  for (const line of markdown.split("\n")) {
    const hit = line.match(FENCE);
    if (open === null) {
      if (hit) open = { fence: hit[1] as string, language: hit[2] ?? "", lines: [] };
      continue;
    }
    const fence = hit?.[1];
    if (
      fence !== undefined &&
      fence[0] === open.fence[0] &&
      fence.length >= open.fence.length &&
      line.trim() === fence
    ) {
      if (open.language === language) blocks.push(open.lines.join("\n"));
      open = null;
    } else open.lines.push(line);
  }
  return blocks;
}
