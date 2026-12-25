import type { Mark } from "@app/canvas/model/board-item";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { marksAfter } from "@app/types/modules/boards/marks";

/** How a part of a text is written, but for where it is. */
export type MarkLook = Omit<Mark, "from" | "to">;
export type MarkKind = keyof MarkLook;

export const MARK_KINDS = [
  "bold",
  "italic",
  "strike",
  "code",
  "link",
] as const satisfies MarkKind[];

/** A part of a text in one look. */
export interface MarkedPart {
  readonly text: string;
  readonly from: number;
  readonly look: MarkLook;
}

/** A text cut where its look changes. */
export function partsOf(text: string, marks: readonly Mark[]): MarkedPart[] {
  const edges = new Set([0, text.length]);
  for (const { from, to } of marks) edges.add(from).add(to);
  const cuts = [...edges].sort((a, b) => a - b);
  return cuts.slice(1).map((to, at) => {
    const from = cuts[at] ?? 0;
    return { text: text.slice(from, to), from, look: lookOn(marks, from) };
  });
}

/** The look of the character at a place of a text. */
function lookOn(marks: readonly Mark[], at: number): MarkLook {
  const mark = marks.find(({ from, to }) => from <= at && at < to);
  if (!mark) return {};
  const { from: _from, to: _to, ...look } = mark;
  return look;
}

/**
 * The look of what is typed at a place: that of the character before it, but for a link, which goes
 * on only inside itself.
 */
export function lookTyped(marks: readonly Mark[], at: number): MarkLook {
  if (at === 0) return {};
  const { link, ...look } = lookOn(marks, at - 1);
  return link !== undefined && lookOn(marks, at).link === link ? { ...look, link } : look;
}

interface Typed {
  readonly from: number;
  readonly to: number;
  readonly length: number;
  readonly look: MarkLook;
}

/**
 * The marks once `length` units, written in `look`, took the place of those from `from` to `to`. Where
 * that would be a part more than a text may have, they are written as what is before them: the page
 * would refuse the whole text.
 */
export function marksTyped(text: string, marks: readonly Mark[], typed: Typed): Mark[] {
  const next = marksPut(text, marks, typed);
  if (next.length <= BOARD_LIMITS.marks) return next;
  return marksPut(text, marks, { ...typed, look: lookOn(marks, typed.from - 1) });
}

function marksPut(text: string, marks: readonly Mark[], { from, to, length, look }: Typed): Mark[] {
  const [head, tail] = [text.slice(0, from), text.slice(to)];
  // Named apart, the two are told from what is beside them, which may be the very same letters.
  const before = head + "\u0001".repeat(to - from) + tail;
  const after = head + "\u0002".repeat(length) + tail;
  const parts = partsOf(after, marksAfter(before, after, marks));
  const cut = cutAt(cutAt(parts, from), from + length);
  return joined(cut.map((part) => (isIn(part, from, from + length) ? { ...part, look } : part)));
}

/** Whether all of a part of a text is written so. */
export function isMarked(
  text: string,
  marks: readonly Mark[],
  [from, to]: readonly [number, number],
  kind: MarkKind,
): boolean {
  const parts = cutAt(cutAt(partsOf(text, marks), from), to);
  const inside = parts.filter((part) => isIn(part, from, to));
  return inside.length > 0 && inside.every(({ look }) => look[kind] !== undefined);
}

/** The marks with a part of the text written so, or no more so with `null`. */
export function marksWith(
  text: string,
  marks: readonly Mark[],
  [from, to]: readonly [number, number],
  look: MarkLook | { readonly [kind in MarkKind]?: null },
): Mark[] {
  const parts = cutAt(cutAt(partsOf(text, marks), from), to);
  return joined(
    parts.map((part) =>
      isIn(part, from, to) ? { ...part, look: { ...part.look, ...look } } : part,
    ),
  );
}

const isIn = (part: MarkedPart, from: number, to: number) =>
  part.text !== "" && part.from >= from && part.from + part.text.length <= to;

function cutAt(parts: readonly MarkedPart[], at: number): MarkedPart[] {
  return parts.flatMap((part) => {
    const into = at - part.from;
    if (into <= 0 || into >= part.text.length) return part;
    return [
      { ...part, text: part.text.slice(0, into) },
      { ...part, from: at, text: part.text.slice(into) },
    ];
  });
}

/** One look as the format writes it: only what it says, always in the same order. */
function saidOf({
  bold,
  italic,
  strike,
  code,
  link,
}: { readonly [kind in MarkKind]?: MarkLook[kind] | null }): MarkLook {
  return {
    ...(bold ? { bold } : {}),
    ...(italic ? { italic } : {}),
    ...(strike ? { strike } : {}),
    ...(code ? { code } : {}),
    ...(link ? { link } : {}),
  };
}

/** Marks in order, two that touch and say the same made one. */
function joined(
  parts: readonly { text: string; from: number; look: Parameters<typeof saidOf>[0] }[],
): Mark[] {
  const marks: Mark[] = [];
  for (const { text, from, look } of parts) {
    const said = saidOf(look);
    if (text === "" || Object.keys(said).length === 0) continue;
    const to = from + text.length;
    const last = marks.at(-1);
    if (last?.to === from && JSON.stringify(saidOf(last)) === JSON.stringify(said))
      marks[marks.length - 1] = { ...last, to };
    else marks.push({ from, to, ...said });
  }
  return marks;
}

/** The address someone typed, as a link of the format holds it; `null` for one it does not take. */
export function linkOf(typed: string): string | null {
  const said = typed.trim();
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(said)) return `mailto:${said}`;
  const url = URL.parse(/^[a-z][a-z\d+-]*:/i.test(said) ? said : `https://${said}`);
  if (!url) return null;
  if (url.protocol === "http:") url.protocol = "https:";
  const isWhole =
    url.protocol === "https:" ? /\w\.\w/.test(url.hostname) : url.protocol === "mailto:";
  return isWhole && url.href.length <= BOARD_LIMITS.link ? url.href : null;
}
