import type { PrototypeDTO } from "@app/types/modules/boards/dto";

/** What the map lays of a screen: its proportions as it plays. */
interface Laid {
  id: string;
  w: number;
  h: number;
  frameH: number;
}

/** A card of the map: its picture's box, its words under it. */
export const MAP_CARD = { w: 176, words: 32 } as const;
const PICTURE = { min: 96, max: 240 };
const GAP = { across: 88, down: 28, between: 56 };

/** Its picture's height: a long screen shows its top, a wide one its whole. */
export const pictureH = ({ w, h, frameH }: Laid) =>
  Math.round(
    Math.min(
      PICTURE.max,
      Math.max(PICTURE.min, (MAP_CARD.w * Math.min(h, frameH)) / Math.max(1, w)),
    ),
  );

export interface Arrow {
  from: string;
  to: string;
  /** Each opens the other: one line, a head at each end. */
  both: boolean;
  d: string;
}

interface Place {
  x: number;
  y: number;
  /** Its picture's height, where its arrows hold. */
  h: number;
}

export interface PathsMap<S> {
  cards: { screen: S; x: number; y: number }[];
  arrows: Arrow[];
  w: number;
  h: number;
  /** The screens no link opens, and that open none. */
  alone: S[];
}

/**
 * The page's screens as its links lead (PRO-11): from the start (PRO-12), each a step further to the
 * right of the first that opens it. What the start does not reach begins a journey of its own, below.
 */
export function pathsOf<S extends Laid>(
  screens: readonly S[],
  { startId, links }: Pick<PrototypeDTO, "startId" | "links">,
): PathsMap<S> {
  const placed = new Map<string, Place>();
  const cards: PathsMap<S>["cards"] = [];
  let bottom = 0;
  let right = 0;
  for (const steps of journeysOf(screens, startId, links)) {
    const tallOf = (step: readonly S[]) =>
      step.reduce((sum, screen) => sum + pictureH(screen) + MAP_CARD.words, 0) +
      (step.length - 1) * GAP.down;
    const tallest = Math.max(...steps.map(tallOf));
    const top = bottom === 0 ? 0 : bottom + GAP.between;
    for (const [at, step] of steps.entries()) {
      const x = at * (MAP_CARD.w + GAP.across);
      let y = top + (tallest - tallOf(step)) / 2;
      for (const screen of step) {
        const h = pictureH(screen);
        placed.set(screen.id, { x, y, h });
        cards.push({ screen, x, y });
        y += h + MAP_CARD.words + GAP.down;
      }
      right = Math.max(right, x + MAP_CARD.w);
    }
    bottom = top + tallest;
  }
  return {
    cards,
    arrows: arrowsOf(links, placed),
    w: right,
    h: bottom,
    alone: screens.filter((screen) => !placed.has(screen.id)),
  };
}

/** Each journey's steps. The screens that open nothing and that nothing opens are in none. */
function journeysOf<S extends Laid>(
  screens: readonly S[],
  startId: string | null,
  links: PrototypeDTO["links"],
): S[][][] {
  const byId = new Map(screens.map((screen) => [screen.id, screen]));
  const opened = new Map<string, S[]>();
  for (const { from, to } of links) {
    const screen = byId.get(to);
    if (screen) opened.set(from, [...(opened.get(from) ?? []), screen]);
  }
  const reached = new Set(links.map(({ to }) => to));
  const start = byId.get(startId ?? "") ?? screens[0];
  // After the start, a journey begins where no link leads, else anywhere on a ring of links.
  const heads = [...screens.filter(({ id }) => !reached.has(id)), ...screens];
  const seen = new Set<string>();
  const journeys: S[][][] = [];
  for (const head of start ? [start, ...heads] : []) {
    if (seen.has(head.id) || !(opened.has(head.id) || reached.has(head.id))) continue;
    seen.add(head.id);
    const steps = [[head]];
    // A list is read to its end as it grows.
    for (const step of steps) {
      const following = step
        .flatMap(({ id }) => opened.get(id) ?? [])
        .filter(({ id }) => !seen.has(id) && seen.add(id));
      if (following.length > 0) steps.push(following);
    }
    journeys.push(steps);
  }
  return journeys;
}

function arrowsOf(links: PrototypeDTO["links"], placed: ReadonlyMap<string, Place>): Arrow[] {
  const known = new Set(links.map(({ from, to }) => `${from} ${to}`));
  return links.flatMap(({ from, to }) => {
    const [source, target] = [placed.get(from), placed.get(to)];
    if (!source || !target) return [];
    const both = known.has(`${to} ${from}`);
    // Drawn once, from the one that comes first.
    if (both && (source.x > target.x || (source.x === target.x && source.y > target.y))) return [];
    return [{ from, to, both, d: lineOf(source, target, both) }];
  });
}

/** The space between a card and the end of a line, and a head's length and half its width. */
const CLEAR = 6;
const HEAD = { long: 7, half: 5 };

/** A curve from a side to the other, one back to an earlier step lower than those that go on. */
function lineOf(from: Place, to: Place, both: boolean): string {
  const back = to.x < from.x;
  const beside = to.x === from.x;
  const at = back ? 0.75 : 0.5;
  const [x1, x2] = back
    ? [from.x - CLEAR, to.x + MAP_CARD.w + CLEAR]
    : [from.x + MAP_CARD.w + CLEAR, beside ? from.x + MAP_CARD.w + CLEAR : to.x - CLEAR];
  const [y1, y2] = [from.y + from.h * at, to.y + to.h * at].map(Math.round) as [number, number];
  const bend = beside ? GAP.across / 2 : Math.max(GAP.across / 2, Math.abs(x2 - x1) / 2);
  const out = back ? -bend : bend;
  const into = beside ? bend : -out;
  const head = (x: number, y: number, side: number) =>
    `M${x + side * HEAD.long} ${y - HEAD.half}L${x} ${y}L${x + side * HEAD.long} ${y + HEAD.half}`;
  return [
    `M${x1} ${y1}C${x1 + out} ${y1} ${x2 + into} ${y2} ${x2} ${y2}`,
    head(x2, y2, Math.sign(into)),
    ...(both ? [head(x1, y1, Math.sign(out))] : []),
  ].join("");
}
