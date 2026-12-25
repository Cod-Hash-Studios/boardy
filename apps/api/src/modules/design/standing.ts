import type { TokenSkip } from "@app/types/modules/design/enums";
import { unread } from "./token-files";
import { type SheetToken, under } from "./tokens";

/** The values a file gives, by token then by theme; `null` for those every theme starts from. */
export type Asked = Map<string, Map<string | null, string>>;

const CALLS = /var\(\s*(--[\w-]+)\s*(,)?|[()]|"[^"]*"|'[^']*'/gi;

/** Whether a value is worth something: a token it names may be lost where what stands in for it is not. */
function isWorth(value: string, stands: (name: string) => boolean): boolean {
  const whole = { worth: true, named: false, spare: true };
  const open = [whole];
  for (const [sign, name, comma] of value.matchAll(CALLS)) {
    if (name) open.push({ worth: true, named: stands(name), spare: comma !== undefined });
    // A bracket alone names nothing, and is worth what it holds.
    else if (sign === "(") open.push({ worth: true, named: false, spare: true });
    else if (sign === ")") {
      const closed = open.pop() ?? whole;
      const holder = open.at(-1) ?? whole;
      holder.worth &&= closed.named || (closed.spare && closed.worth);
    }
  }
  return whole.worth;
}

/** Every token a value calls, in a fallback too: a browser counts them all to find one made of itself. */
const calledIn = (value: string) =>
  [...value.matchAll(/var\(\s*(--[\w-]+)/gi)].map(([, name = ""]) => name);

/** One token being judged: the value it is worth now, and the tokens it calls left to judge before it. */
interface Way {
  name: string;
  value: string;
  /** Under which theme the file gives it; `undefined` for a value of the sheet's own. */
  of: string | null | undefined;
  calls: readonly string[];
  next: number;
  looped: boolean;
}

/** More tokens followed than any real file asks for: one of 4,000 under nine themes takes 100,000. */
const MOST_STEPS = 1_000_000;

/**
 * Leaves out of what a file asks each value worth nothing once written: a theme's for a token that
 * has none outside it, one that calls a token found nowhere, or itself in the end. A value left
 * uncovers the sheet's own, which the others are judged by. The sheet's values are its own matter:
 * they stand, unless they make a ring among themselves.
 */
export function keepStanding(
  asked: Asked,
  held: ReadonlyMap<string, SheetToken>,
  leave: (name: string, theme: string | null, why: TokenSkip) => void,
): void {
  const themes = new Set<string | null>([null]);
  for (const values of asked.values()) for (const theme of values.keys()) themes.add(theme);
  for (const token of held.values())
    for (const theme of Object.keys(token.themes)) themes.add(theme);
  const read = new Map<string, readonly string[]>();
  let steps = 0;
  let left = true;

  const drop = (name: string, theme: string | null, why: TokenSkip) => {
    asked.get(name)?.delete(theme);
    leave(name, theme, why);
    left = true;
  };
  const follow = (count: number) => {
    steps += count;
    if (steps > MOST_STEPS)
      throw unread("These tokens name one another in too many ways to be followed");
  };
  const wayOf = (name: string, theme: string | null): Way | null => {
    follow(1);
    const values = asked.get(name);
    const token = held.get(name);
    const own = theme === null ? undefined : token && under(token, theme);
    const of =
      theme !== null && values?.has(theme) ? theme : !own && values?.has(null) ? null : undefined;
    const value = of === undefined ? own || token?.value : values?.get(of);
    if (!value) return null;
    const calls = read.get(value) ?? calledIn(value);
    read.set(value, calls);
    return { name, value, of, calls, next: 0, looped: false };
  };
  const judge = (theme: string | null) => {
    const standing = new Map<string, boolean>();
    const stands = (name: string) => standing.get(name) ?? false;
    for (const start of asked.keys()) {
      /** From the token asked of to the one it needs judged first: a loop, for a chain has no end. */
      const ways: Way[] = [];
      const places = new Map<string, number>();
      const enter = (name: string) => {
        const way = wayOf(name, theme);
        if (!way) return void standing.set(name, false);
        places.set(name, ways.length);
        ways.push(way);
      };
      if (!standing.has(start)) enter(start);
      for (let way = ways.at(-1); way; way = ways.at(-1)) {
        const call = way.calls[way.next++];
        if (call !== undefined) {
          const place = places.get(call);
          follow(place === undefined ? 1 : ways.length - place);
          if (place !== undefined) {
            const ring = ways.slice(place);
            const given = ring.filter(({ of }) => of !== undefined);
            for (const one of given.length > 0 ? given : ring) one.looped = true;
          } else if (!standing.has(call)) enter(call);
          continue;
        }
        ways.pop();
        places.delete(way.name);
        if (way.of === undefined) standing.set(way.name, !way.looped);
        else if (!way.looped && isWorth(way.value, stands)) standing.set(way.name, true);
        else {
          drop(way.name, way.of, "reference");
          enter(way.name);
        }
      }
    }
  };

  // One left under a theme may be what another one stood by.
  while (left) {
    left = false;
    for (const [name, values] of asked)
      if (!values.has(null) && !held.get(name)?.value)
        for (const theme of [...values.keys()]) drop(name, theme, "base");
    for (const theme of themes) judge(theme);
  }
  for (const [name, values] of asked) if (values.size === 0) asked.delete(name);
}
