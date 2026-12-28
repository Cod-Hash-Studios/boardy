import type { LibraryDevice, LibraryKind, LibraryType } from "@app/types/modules/library/enums";
import type { Entry } from "./catalogue";
import {
  COLOURS,
  EMPTY_WORDS,
  LIKENESS,
  LOOKS,
  type Meaning,
  NEGATIONS,
  SCREENS,
  TRADES,
} from "./lexicon";

/**
 * The library's order: from a sentence, the references nearest to what it asks, no two alike in a
 * row. Words against a lexicon, no service and no model asked, so one sentence has one answer.
 */

/** A word as both sides write it: no accent, no capital, no plural. */
const bare = (word: string) => (word.length > 3 ? word.replace(/[sx]$/, "") : word);
const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("œ", "oe");

/** The words of each part of a sentence, a part ending at its punctuation. */
const partsOf = (text: string): string[][] =>
  plain(text)
    .split(/[.,;:!?()\n]+/)
    .map((part) => (part.match(/[\p{L}\p{N}]+/gu) ?? []).map(bare));

const wordsOf = (text: string): string[] => partsOf(text).flat();

interface Expression {
  words: string[];
  meanings: Meaning[];
}

/** The lexicon by the first letter of its expressions, the longest first. */
const EXPRESSIONS = (() => {
  const all = new Map<string, Expression>();
  for (const meaning of [...TRADES, ...SCREENS, ...LOOKS, ...COLOURS]) {
    for (const said of meaning.said.split(",")) {
      const words = said.trim().split(/\s+/).map(bare);
      const key = words.join(" ");
      const held = all.get(key) ?? { words, meanings: [] };
      held.meanings.push(meaning);
      all.set(key, held);
    }
  }
  const byLetter = new Map<string, Expression[]>();
  for (const one of [...all.values()].sort((a, b) => b.words.length - a.words.length)) {
    const letter = one.words[0]?.charAt(0) ?? "";
    byLetter.set(letter, [...(byLetter.get(letter) ?? []), one]);
  }
  return byLetter;
})();

const says = (expected: string, word: string | undefined) =>
  word !== undefined &&
  (expected.endsWith("*") ? word.startsWith(expected.slice(0, -1)) : word === expected);

interface Asked {
  meanings: { meaning: Meaning; sign: 1 | -1 }[];
  /** Words the lexicon does not hold, looked for in the references' own. */
  others: string[];
  /** Words after "like": a site's name, perhaps. */
  like: string[];
}

/** Words a negation reaches past itself: "pas trop sombre". */
const NEGATED = 3;

function understood(text: string): Asked {
  const asked: Asked = { meanings: [], others: [], like: [] };
  for (const words of partsOf(text)) {
    let negated = 0;
    let like = 0;
    for (let at = 0; at < words.length; ) {
      const word = words[at] as string;
      if (NEGATIONS.has(word)) negated = NEGATED + 1;
      if (like > 0) asked.like.push(word);
      if (LIKENESS.has(word)) like = 4;
      const found = EXPRESSIONS.get(word.charAt(0))?.find((one) =>
        one.words.every((expected, offset) => says(expected, words[at + offset])),
      );
      if (found) {
        for (const meaning of found.meanings)
          asked.meanings.push({ meaning, sign: negated > 0 ? -1 : 1 });
        negated = 0;
      } else if (word.length > 2 && !EMPTY_WORDS.has(word) && negated === 0)
        asked.others.push(word);
      at += found?.words.length ?? 1;
      negated = Math.max(0, negated - 1);
      like = Math.max(0, like - 1);
    }
  }
  return asked;
}

type Lab = readonly [number, number, number];

/** A colour in Oklab, where a distance is what an eye sees. */
export function labOf(hex: string): Lab {
  const [r, g, b] = [0, 2, 4].map((at) => {
    const value = Number.parseInt(hex.replace("#", "").slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Past it, two colours have no more in common. */
const APART = 0.22;

/** How near a reference's palette comes to a colour, 0 to 1; its ground counts for more than a detail. */
function nearness(entry: Read, wanted: Lab): number {
  return Math.max(
    ...entry.palette.map((colour, index) => {
      // A hue counts double a shade: pale pink is a pink, never a grey.
      const [dl, da, db] = colour.map((value, axis) => value - (wanted[axis] as number)) as [
        number,
        number,
        number,
      ];
      const away = Math.hypot(dl * 0.6, da * 1.6, db * 1.6);
      return Math.max(0, 1 - away / APART) * (index === 0 ? 1 : 0.85);
    }),
  );
}

type Ground = "dark" | "light" | "middle";

/** A reference with what the ranking reads of it, worked out once. */
interface Read {
  entry: Entry;
  palette: Lab[];
  ground: Ground;
  /** Its own words: its title's, its trades', its style's. */
  words: ReadonlySet<string>;
  site: string[];
}

function read(entry: Entry): Read {
  const palette = entry.colours.map(labOf);
  const light = palette[0]?.[0] ?? 0.5;
  return {
    entry,
    palette,
    ground: light < 0.45 ? "dark" : light > 0.85 ? "light" : "middle",
    words: new Set(wordsOf([entry.title, ...entry.for, ...entry.style].join(" "))),
    site: wordsOf(entry.site),
  };
}

const KIND_WEIGHT: Record<LibraryKind, number> = {
  site: 0.1,
  app: 1.2,
  brand: 0.8,
  visual: 1,
  "3d": 2.5,
  shop: 1,
};

/** A screen named weighs more than a trade: who asks for a bank's settings wants settings first. */
const SCREEN = { main: 4, beside: 3, landing: 1.5, device: 1 } as const;

function screenOf({ types, device }: Entry, meaning: Meaning): number {
  const held = meaning.device === device ? SCREEN.device : 0;
  if (!meaning.type || !types.includes(meaning.type)) return held;
  if (meaning.type === "landing") return held + SCREEN.landing;
  return held + (types[0] === meaning.type ? SCREEN.main : SCREEN.beside);
}

function answersTo(one: Read, meaning: Meaning): number {
  const { entry } = one;
  const trades = entry.for
    .map((trade) => meaning.for?.[trade] ?? 0)
    .sort((left, right) => right - left);
  // One trade answers; more of them tell two that both answer apart.
  const trade = (trades[0] ?? 0) + 0.15 * trades.slice(1).reduce((sum, each) => sum + each, 0);
  const kind = meaning.kind && entry.kinds.includes(meaning.kind) ? KIND_WEIGHT[meaning.kind] : 0;
  const hits = meaning.style
    ? entry.style.filter((said) => meaning.style?.some((word) => said.includes(word))).length
    : 0;
  const style = hits > 0 ? 1 + 0.25 * Math.min(2, hits - 1) : 0;
  const ground = meaning.ground === one.ground ? 0.8 : 0;
  const colour = meaning.colour ? 2 * nearness(one, labOf(meaning.colour)) : 0;
  return trade + screenOf(entry, meaning) + kind + style + ground + colour;
}

const OWN_WORD = 0.7;
const NAMED = 5;
/** What is refused is meant more than what is asked beside it. */
const UNWANTED = 2;

/** Whether "like …" names its site: by its whole name, or by the first word of a longer one. */
const isNamed = ({ site: [first = "", ...rest] }: Read, { like }: Asked) =>
  like.includes(first) && (rest.length === 0 || first.length > 3);

const shared = (one: readonly string[], other: readonly string[]) =>
  one.filter((value) => other.includes(value)).length;

function relevance(
  one: Read,
  asked: Asked,
  colour: Lab | undefined,
  named: readonly Read[],
): number {
  let score = colour ? 3 * nearness(one, colour) : 0;
  for (const { meaning, sign } of asked.meanings) {
    const answer = answersTo(one, meaning);
    score += sign > 0 ? answer : -UNWANTED * answer;
  }
  const own = asked.others.filter((word) => one.words.has(word)).length;
  score += OWN_WORD * Math.min(2, own);
  // The one named, then those of its trades and its look: "like Linear" asks for a choice too.
  for (const model of named)
    score +=
      model === one
        ? NAMED
        : shared(one.entry.for, model.entry.for) + shared(one.entry.style, model.entry.style);
  return score;
}

/** How much of its score a reference keeps after those already picked. */
function freshness(one: Read, picked: readonly Read[], browsing: boolean): number {
  let kept = 1;
  for (const [back, before] of picked.slice(-4).reverse().entries()) {
    if (back === 0 && before.ground === one.ground) kept *= 0.92;
    kept *= 0.97 ** shared(one.entry.style, before.entry.style);
    if (one.entry.site === before.entry.site) kept *= 0.7;
    // Nothing asked, the trades are what is shown of the library: each in its turn.
    if (browsing) {
      kept *= 0.7 ** shared(one.entry.for, before.entry.for);
      kept *= 0.95 ** shared(one.entry.kinds, before.entry.kinds);
      kept *= 0.9 ** shared(one.entry.types, before.entry.types);
    }
  }
  return kept;
}

/** Dark pages in a row, at most, while another remains: a wall of them is one page seen eight times. */
const DARK_IN_A_ROW = 2;

function varied(ranked: readonly { one: Read; score: number }[], browsing: boolean, dark: boolean) {
  const left = [...ranked];
  const picked: Read[] = [];
  while (left.length > 0) {
    const last = picked.slice(-DARK_IN_A_ROW);
    const enough =
      !dark && last.length === DARK_IN_A_ROW && last.every(({ ground }) => ground === "dark");
    const open = enough && left.some(({ one }) => one.ground !== "dark");
    let best = -1;
    let most = Number.NEGATIVE_INFINITY;
    for (const [at, { one, score }] of left.entries()) {
      if (open && one.ground === "dark") continue;
      const value = score * freshness(one, picked, browsing);
      if (value > most + 1e-9) {
        most = value;
        best = at;
      }
    }
    const [next] = left.splice(best, 1);
    if (next) picked.push(next.one);
  }
  return picked;
}

/** Under this part of the best score, a reference answers something else. */
const NEAR_ENOUGH = 0.35;
/** Fewer than these, there is no choice to make. */
const CHOICE = 3;

export interface Sought {
  words?: string;
  kind?: LibraryKind;
  type?: LibraryType;
  device?: LibraryDevice;
  colour?: string;
  limit: number;
}

const readings = new WeakMap<readonly Entry[], Read[]>();
function readingOf(catalogue: readonly Entry[]): Read[] {
  const held = readings.get(catalogue) ?? catalogue.map(read);
  readings.set(catalogue, held);
  return held;
}

/** The best first, for a sentence, a kind, a type, a device or a colour; with none of them, a varied walk through all. */
export function ranked(
  catalogue: readonly Entry[],
  { words = "", kind, type, device, colour, limit }: Sought,
): Entry[] {
  const among = readingOf(catalogue).filter(
    ({ entry }) =>
      (!kind || entry.kinds.includes(kind)) &&
      (!type || entry.types.includes(type)) &&
      (!device || entry.device === device),
  );
  const asked = understood(words);
  const wanted = colour ? labOf(colour) : undefined;
  const named = among.filter((one) => isNamed(one, asked));
  const scored = among
    .map((one) => ({ one, score: relevance(one, asked, wanted, named) }))
    .sort((left, right) => right.score - left.score);
  const best = scored[0]?.score ?? 0;
  const dark = asked.meanings.some(({ meaning, sign }) => sign > 0 && meaning.ground === "dark");
  if (best <= 0)
    return varied(
      among.map((one) => ({ one, score: 1 })),
      true,
      false,
    )
      .slice(0, limit)
      .map(({ entry }) => entry);
  const near = scored.filter(
    ({ score }, index) => score >= best * NEAR_ENOUGH || (index < CHOICE && score > 0),
  );
  return varied(near, false, dark)
    .slice(0, limit)
    .map(({ entry }) => entry);
}
