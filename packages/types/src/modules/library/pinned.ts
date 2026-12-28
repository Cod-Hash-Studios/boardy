/**
 * How a reference stands on a board (LIB-13), in the page's units: its picture, its site's name and
 * link under it. An agent's `pin` and a person's hand put it there alike.
 */

/** The section's name, which the agent is told too: read by it, never translated. */
export const REFERENCES_SECTION = "References";

const HEIGHT = 320;
/** Between two references, and around them in their section. */
const GAP = 40;
/** Under the section's name. */
const TOP = 80;
/** Between a picture and its credit. */
const UNDER = 12;
/** Between the section and what the page holds already. */
const ASIDE = 200;
/** A credit's letters, at the size a text takes when it says none. */
const CREDIT = { size: 20, wide: 0.6, high: 1.25 };

interface Point {
  readonly x: number;
  readonly y: number;
}
interface Box extends Point {
  readonly w: number;
  readonly h: number;
}
interface Pinned {
  readonly id: string;
  readonly site: string;
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

/** A reference's picture and its credit, the picture's corner at a point. */
export function pinned({ id, site, url, width, height }: Pinned, { x, y }: Point) {
  const text = `${site}\n${url}`;
  const image = { x, y, w: Math.round((HEIGHT * width) / height), h: HEIGHT };
  return {
    // Moved together: a picture never leaves its credit behind.
    group: [`reference ${id}`],
    image,
    note: {
      text,
      marks: [{ from: site.length + 1, to: text.length, link: url }],
      box: {
        x,
        y: y + HEIGHT + UNDER,
        w: Math.ceil(Math.max(site.length, url.length) * CREDIT.size * CREDIT.wide),
        h: 2 * CREDIT.size * CREDIT.high,
      },
    },
  };
}

/** Whether these notes credit it already (LIB-14). */
export const isPinned = ({ url }: Pick<Pinned, "url">, credits: readonly string[]): boolean =>
  credits.some((said) => said.split("\n").includes(url));

/** Where the next one goes in the section, right of what it holds. */
export const nextIn = (section: Box, held: readonly Box[]): Point => ({
  x: Math.max(section.x, ...held.map(({ x, w }) => x + w)) + GAP,
  y: section.y + TOP,
});

/** Where a new section goes: right of everything the page holds, level with its top. */
export const besideAll = (all: readonly Box[]): Point =>
  all.length === 0
    ? { x: 0, y: 0 }
    : {
        x: Math.max(...all.map(({ x, w }) => x + w)) + ASIDE,
        y: Math.min(...all.map(({ y }) => y)),
      };

/** The section's box once it holds these too: never smaller, never moved. */
export function holding(section: Box, boxes: readonly Box[]): Box {
  const right = Math.max(section.x + section.w, ...boxes.map(({ x, w }) => x + w + GAP));
  const bottom = Math.max(section.y + section.h, ...boxes.map(({ y, h }) => y + h + GAP));
  return { x: section.x, y: section.y, w: right - section.x, h: bottom - section.y };
}
