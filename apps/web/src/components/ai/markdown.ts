/**
 * The markdown subset AI text is shown in: paragraphs, strong, emphasis, code, lists, and headings
 * as strong lines. HTML stays text. Images and links become text and are never fetched or followed,
 * since a prompt-injected model could leak what it read through a remote address.
 * `AiText` renders the nodes as React elements, so no string reaches the document as HTML.
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  | { kind: "code"; text: string };

export type Block =
  | { kind: "paragraph"; lines: Inline[][] }
  | { kind: "heading"; children: Inline[] }
  | { kind: "list"; ordered: boolean; entries: Inline[][] }
  | { kind: "code"; text: string };

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d{1,9}[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(```|~~~)/;

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: Inline[][] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: "paragraph", lines: paragraph });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      for (
        index++;
        index < lines.length && !(lines[index] ?? "").trimStart().startsWith(fence[1] ?? "");
        index++
      )
        code.push(lines[index] ?? "");
      blocks.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", children: parseInline(heading[1] ?? "") });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const ordered = numbered !== null;
      const entry = parseInline((bullet ?? numbered)?.[1] ?? "");
      const last = blocks.at(-1);
      if (last?.kind === "list" && last.ordered === ordered) last.entries.push(entry);
      else blocks.push({ kind: "list", ordered, entries: [entry] });
      continue;
    }
    paragraph.push(parseInline(line));
  }
  flush();
  return blocks;
}

/** Links, images and autolinks become text before the inline marks are read. */
const IMAGE = /!\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g;
const LINK = /\[([^\]]+)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g;
const AUTOLINK = /<((?:https?|mailto|ftp):[^>\s]+)>/gi;

function neutralised(text: string): string {
  return text
    .replace(IMAGE, (_, description: string) => (description ? `[${description}]` : ""))
    .replace(LINK, (_, label: string, address: string) =>
      address && address !== label ? `${label} (${address})` : label,
    )
    .replace(AUTOLINK, "$1");
}

/** Deeper marks than this are plain text. */
const MAX_DEPTH = 2;

export function parseInline(source: string): Inline[] {
  return marks(neutralised(source), 0);
}

const DELIMITERS = ["`", "**", "__", "*", "_"] as const;
type Delimiter = (typeof DELIMITERS)[number];

/**
 * Scans a line once. Each closer lookup is cached per delimiter, and an opener reads only the
 * character before it, so hostile input such as `"*_".repeat(n)` stays linear.
 */
function marks(text: string, depth: number): Inline[] {
  if (depth >= MAX_DEPTH) return text ? [{ kind: "text", text }] : [];
  const nodes: Inline[] = [];
  const next = new Map<Delimiter, number>();
  let plain = "";
  const closerOf = (delimiter: Delimiter, from: number): number => {
    const known = next.get(delimiter);
    if (known !== undefined && (known === -1 || known >= from)) return known;
    const found = text.indexOf(delimiter, from);
    next.set(delimiter, found);
    return found;
  };
  const push = (node: Inline) => {
    if (plain) nodes.push({ kind: "text", text: plain });
    plain = "";
    nodes.push(node);
  };
  for (let at = 0; at < text.length; ) {
    const delimiter = DELIMITERS.find((candidate) => text.startsWith(candidate, at));
    const open = delimiter ? at + delimiter.length : at;
    // `snake_case` is no emphasis: an underscore opens only after a non-word character.
    const opens =
      delimiter !== undefined &&
      (delimiter === "`" || /\S/.test(text[open] ?? "")) &&
      !(delimiter.startsWith("_") && /\w/.test(text[at - 1] ?? ""));
    const close = opens ? closerOf(delimiter, open + 1) : -1;
    if (delimiter && close > open && (delimiter === "`" || /\S/.test(text[close - 1] ?? ""))) {
      const inner = text.slice(open, close);
      push(
        delimiter === "`"
          ? { kind: "code", text: inner }
          : { kind: delimiter.length === 2 ? "strong" : "em", children: marks(inner, depth + 1) },
      );
      at = close + delimiter.length;
      continue;
    }
    plain += text[at];
    at++;
  }
  if (plain) nodes.push({ kind: "text", text: plain });
  return nodes;
}
