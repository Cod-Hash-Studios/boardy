import type { DeliveryDTO } from "@app/types/modules/design/dto";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { clipped } from "../../common/clipped";
import type { Baseline } from "../versions";
import { askedBy } from "./change";
import { declarationsIn, namedIn } from "./css";
import { themesOf, tokensOf, under } from "./tokens";

/** A screen the board shows, with every part it includes, a component's own among them. */
interface Shown {
  id: string;
  pageId: string;
  title: string;
  path: string;
  fileSha256: string;
  parts: readonly string[];
}

/** The board as it stands, as a delivery is compared with it. */
export interface Now {
  screens: readonly Shown[];
  /** Each part's SHA-256. */
  parts: ReadonlyMap<string, string>;
  css: string;
}

type ScreenSince = Omit<DeliveryDTO["screens"][number], "own">;
type Since = Omit<DeliveryDTO, "state" | "screens"> & { screens: ScreenSince[] };
type Told = DeliveryDTO["tokens"][number];
type TokenChange = Omit<Told, "screens">;

const past = (count: number, most: number) => Math.max(0, count - most);
/** A name or a value of a sheet has no length of its own, and is told once for each screen. */
const cut = (text: string) => clipped(text, DESIGN_LIMITS.toldSigns);

/** What a sheet makes a token worth. */
interface Worth {
  /** Everywhere; `undefined` for a token it does not write. */
  value?: string;
  themes: Readonly<Record<string, string>>;
  /** For a width or in one place, by what holds it: hashed, since each token of a block would hold it whole. */
  places: Map<number | bigint, string>;
}
const NOTHING: Worth = { themes: {}, places: new Map() };

function worthsIn(css: string): ReadonlyMap<string, Worth> {
  const worths = new Map<string, Worth>(
    tokensOf(css).map(({ name, value, themes }) => [name, { value, themes, places: new Map() }]),
  );
  const places = new Map<readonly string[], number | bigint>();
  for (const one of declarationsIn(css)) {
    if (!one.property.startsWith("--") || themesOf(one).length > 0) continue;
    const place = places.get(one.within) ?? Bun.hash(JSON.stringify(one.within));
    places.set(one.within, place);
    const worth = worths.get(one.property) ?? { themes: {}, places: new Map() };
    worth.places.set(place, one.value);
    worths.set(one.property, worth);
  }
  return worths;
}

/** What two sheets make one token worth differently, found as it is asked: a sheet writes 28,000 under 20 themes. */
function* changesOf(name: string, was = NOTHING, now = NOTHING): Generator<TokenChange> {
  const changed = (theme: string | null, before?: string, after?: string) => ({
    name,
    theme,
    before: before ?? null,
    after: after ?? null,
  });
  if (was.value !== now.value) yield changed(null, was.value, now.value);
  for (const theme in was.themes)
    if (under(was, theme) !== under(now, theme))
      yield changed(theme, under(was, theme), under(now, theme));
  for (const theme in now.themes)
    if (under(was, theme) === undefined) yield changed(theme, undefined, under(now, theme));
  for (const [place, before] of was.places)
    if (now.places.get(place) !== before) yield changed(null, before, now.places.get(place));
  for (const [place, after] of now.places)
    if (!was.places.has(place)) yield changed(null, undefined, after);
}

/** What a file asks the sheet for, with what the sheet makes those of. */
function reachIn(css: string): (html: string) => ReadonlySet<string> {
  const makes = new Map<string, Set<string>>();
  for (const { property, value } of declarationsIn(css)) {
    if (!property.startsWith("--")) continue;
    const held = makes.get(property) ?? new Set<string>();
    for (const name of namedIn(value)) held.add(name);
    makes.set(property, held);
  }
  return (html) => {
    // A set is walked to its end, what is added on the way with it.
    const found = new Set(askedBy(html));
    for (const name of found) for (const other of makes.get(name) ?? []) found.add(other);
    return found;
  };
}

/** Some of the tokens changed, each a bit by its number: what a file shows and what a sheet changed are compared 32 at once. */
function bitsOf(numbers: Iterable<number>, count: number): Uint32Array {
  const bits = new Uint32Array(Math.ceil(count / 32));
  for (const one of numbers) bits[one >>> 5] = (bits[one >>> 5] ?? 0) | (1 << (one & 31));
  return bits;
}
const holds = (bits: Uint32Array, one: number) =>
  ((bits[one >>> 5] ?? 0) & (1 << (one & 31))) !== 0;
/** Those of `bits`, from the least. */
function* numbersIn(bits: Uint32Array): Generator<number> {
  for (const [at, word] of bits.entries())
    for (let left = word; left !== 0; left &= left - 1)
      yield at * 32 + 31 - Math.clz32(left & -left);
}

/**
 * What changed since each screen's latest delivery (HIS-08, DSG-18): its own file, a part it
 * includes, a token it names. `texts` holds the files' texts, `null` when they are too many to read:
 * which screens a token touches is then not told. The first tokens and the first parts are told, the
 * others counted: a sheet writes 14,000 that 300 screens show, 200 MB of an answer.
 */
export function sinceDelivery(
  baseline: Baseline | null,
  now: Now,
  texts: ReadonlyMap<string, string> | null,
): Since {
  const deliveries = baseline?.deliveries ?? [];
  const was = new Map(
    deliveries.flatMap((delivery) =>
      delivery.screens.map((screen) => [screen.id, { delivery, screen }] as const),
    ),
  );
  const worths = worthsIn(now.css);
  const tokens = new Map<string, Told>();
  /** The tokens changed since any sheet, numbered as they are met: the first `named` are told, the others counted. */
  const numbers = new Map<string, number>();
  let named = 0;
  /** Of each sheet, its changes that are told, and the numbers of all the tokens changed since. */
  const sheets = new Map<string | null, { told: Set<Told>; changed: number[] }>();
  for (const sheet of new Set(deliveries.map((one) => one.sheet))) {
    const before = worthsIn(baseline?.sheets[sheet ?? ""] ?? "");
    const told = new Set<Told>();
    const changed: number[] = [];
    sheets.set(sheet, { told, changed });
    for (const name of new Set([...before.keys(), ...worths.keys()])) {
      let number: number | undefined;
      for (const change of changesOf(name, before.get(name), worths.get(name))) {
        if (number === undefined) {
          number = numbers.get(name) ?? numbers.size;
          numbers.set(name, number);
          changed.push(number);
        }
        const full = tokens.size === DESIGN_LIMITS.told;
        if (!full) named = numbers.size;
        // One change says that it changed: the others are not looked for.
        else if (number >= named) break;
        const key = JSON.stringify(change);
        const one = tokens.get(key) ?? (full ? null : { ...change, screens: texts ? [] : null });
        if (!one) continue;
        tokens.set(key, one);
        told.add(one);
      }
    }
  }
  const nameOf = [...numbers.keys()];
  const changedSince = new Map(
    [...sheets].map(([sheet, { changed }]) => [sheet, bitsOf(changed, numbers.size)]),
  );
  // Read once a file, however many screens show it and however many tokens changed.
  const reach = reachIn(now.css);
  const shownIn = new Map(
    [...(texts ?? [])].map(([path, text]) => {
      const shown = [...reach(text)].flatMap((name) => numbers.get(name) ?? []);
      return [path, bitsOf(shown, numbers.size)];
    }),
  );
  const components = new Map<string, DeliveryDTO["components"][number]>();
  const partsOf = new Map(
    deliveries.map((one) => [one, new Map(one.parts.map((part) => [part.path, part.sha256]))]),
  );
  // As last delivered with any screen: a delivery holds the parts its own screens showed alone.
  const lastParts = new Map([...partsOf.values()].reverse().flatMap((held) => [...held]));
  const screens = now.screens.map((row): ScreenSince => {
    const { id, pageId, title, path } = row;
    const before = was.get(id);
    if (!before)
      return {
        id,
        pageId,
        title,
        path,
        state: "new",
        deliveredAt: null,
        file: false,
        parts: [],
        moreParts: 0,
        tokens: [],
        moreTokens: 0,
      };
    const held = partsOf.get(before.delivery);
    const parts = row.parts.filter(
      (part) => (held?.get(part) ?? lastParts.get(part)) !== now.parts.get(part),
    );
    for (const part of parts) {
      const one = components.get(part) ?? {
        path: part,
        state: !lastParts.has(part) ? "new" : now.parts.has(part) ? "changed" : "removed",
        screens: [],
        moreScreens: 0,
      };
      if (one.screens.length < DESIGN_LIMITS.toldIn) one.screens.push(id);
      else one.moreScreens++;
      components.set(part, one);
    }
    const { sheet } = before.delivery;
    const shown = bitsOf([], numbers.size);
    for (const file of [path, ...row.parts])
      for (const [at, word] of (shownIn.get(file) ?? []).entries())
        shown[at] = (shown[at] ?? 0) | word;
    for (const [at, word] of (changedSince.get(sheet) ?? []).entries())
      shown[at] = (shown[at] ?? 0) & word;
    for (const one of sheets.get(sheet)?.told ?? [])
      if (holds(shown, numbers.get(one.name) ?? -1)) one.screens?.push(id);
    const first: string[] = [];
    let count = 0;
    for (const number of numbersIn(shown))
      if (++count <= DESIGN_LIMITS.toldIn) first.push(cut(nameOf[number] ?? ""));
    const file = before.screen.sha256 !== row.fileSha256;
    return {
      id,
      pageId,
      title,
      path,
      state: file || parts.length > 0 || count > 0 ? "changed" : "same",
      deliveredAt: before.delivery.at,
      file,
      parts: parts.slice(0, DESIGN_LIMITS.toldIn),
      moreParts: past(parts.length, DESIGN_LIMITS.toldIn),
      tokens: first,
      moreTokens: count - first.length,
    };
  });
  const standing = new Set(now.screens.map((row) => row.id));
  const [latest] = deliveries;
  return {
    last: latest ? { at: latest.at, by: latest.by } : null,
    screens,
    removed: [...was.values()].flatMap(({ screen: { id, title } }) =>
      standing.has(id) ? [] : [{ id, title }],
    ),
    tokens: [...tokens.values()].map((one) => ({
      ...one,
      name: cut(one.name),
      theme: one.theme && cut(one.theme),
      before: one.before && cut(one.before),
      after: one.after && cut(one.after),
    })),
    moreTokens: numbers.size - named,
    components: [...components.values()].slice(0, DESIGN_LIMITS.told),
    moreComponents: past(components.size, DESIGN_LIMITS.told),
  };
}
