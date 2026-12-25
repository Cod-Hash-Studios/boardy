/*
 * Registries assembled from each module's share. A spread would let a later module silently
 * replace an earlier one's key, so a duplicate fails to compile and throws again at load.
 */

/** `true` when `K` holds a key that is no literal: `string`, or a pattern such as `` `GET /${string}` ``. */
type WideKey<K> = K extends PropertyKey
  ? Record<never, never> extends Record<K, 1>
    ? true
    : never
  : never;

/** A widened part would make every key check vacuous, so it is refused too. */
type WidenedPart<P> = {
  [A in keyof P]: [WideKey<keyof P[A]>] extends [never] ? never : A;
}[keyof P];

type OthersKeys<P, A extends keyof P> = {
  [B in Exclude<keyof P, A | WidenedPart<P>>]: keyof P[B];
}[Exclude<keyof P, A | WidenedPart<P>>];

/** Types each fault as the sentence that names it, so the compile error reads as the fix. */
type Disjoint<P> = string extends keyof P
  ? "the modules are widened to string: list each one by its name, without an annotation"
  : {
      [A in keyof P]: A extends WidenedPart<P>
        ? `${A & string} is widened: its keys must stay literal, without a cast or an annotation`
        : {
            [K in keyof P[A]]: K extends OthersKeys<P, A>
              ? `${K & string} is declared by ${A & string} and by another module: one declares it`
              : P[A][K];
          };
    };

type Intersection<U> = (U extends unknown ? (part: U) => void : never) extends (
  part: infer I,
) => void
  ? I
  : never;

/** Disjoint parts make the intersection a merge. Mapping it once makes a hover show the entries. */
export type Merged<P> = Intersection<P[keyof P]> extends infer I ? { [K in keyof I]: I[K] } : never;

export type OwnersOf<P> = {
  [K in keyof Merged<P>]: { [A in keyof P]: K extends keyof P[A] ? A : never }[keyof P];
};

/** The module that declares each key, for where a key's home matters, such as a message namespace. */
export function ownersOf<const P extends Record<string, Record<string, unknown>>>(
  parts: P,
): OwnersOf<P> {
  return Object.fromEntries(
    Object.entries(parts).flatMap(([part, entries]) =>
      Object.keys(entries).map((key) => [key, part]),
    ),
  ) as OwnersOf<P>;
}

/** Repeats the `Disjoint` check for what a cast let through. */
function mergeAtLoad(registry: string, parts: Record<string, Record<string, unknown>>) {
  // Maps, because a key like `__proto__` on a plain object would set the prototype.
  const owner = new Map<string, string>();
  const merged = new Map<string, unknown>();
  for (const [part, entries] of Object.entries(parts))
    for (const [key, value] of Object.entries(entries)) {
      const first = owner.get(key);
      if (first !== undefined)
        throw new Error(`${registry}: ${key} is declared by ${first} and by ${part}`);
      owner.set(key, part);
      merged.set(key, value);
    }
  return Object.fromEntries(merged);
}

/** Merges each module's share into one map, such as `API_ROUTES` or `STATUS_OF`. */
export function registry<const P extends Record<string, Record<string, unknown>>>(
  name: string,
  parts: P & Disjoint<P>,
): Merged<P> {
  return mergeAtLoad(name, parts as Record<string, Record<string, unknown>>) as Merged<P>;
}

type OthersValues<P, A extends keyof P> = {
  [B in Exclude<keyof P, A>]: P[B] extends readonly (infer V)[] ? V : never;
}[Exclude<keyof P, A>];

type SharedValues<P> = {
  [A in keyof P]: (P[A] extends readonly (infer V)[] ? V : never) & OthersValues<P, A>;
}[keyof P];

type ValuesOf<L> = L extends readonly (infer V)[] ? V : never;

/** Catches partial widening too, such as `("a" | (string & {}))[]`. */
type WidenedList<P> = {
  [A in keyof P]: [ValuesOf<P[A]>] extends [never]
    ? never
    : true extends (
          ValuesOf<P[A]> extends string
            ? string extends ValuesOf<P[A]>
              ? true
              : IsPattern<ValuesOf<P[A]>>
            : true
        )
      ? A
      : never;
}[keyof P];

/** `true` for a string type that is no literal: `string & {}`, a template pattern. */
type IsPattern<V> = V extends string
  ? Record<never, never> extends Record<V, 1>
    ? true
    : false
  : true;

type RepeatedValues<P> = {
  [A in keyof P]: P[A] extends readonly unknown[] ? Repeated<P[A]> : never;
}[keyof P];
type Repeated<L extends readonly unknown[], Seen = never> = L extends readonly [infer H, ...infer T]
  ? (H extends Seen ? H : never) | Repeated<T, Seen | H>
  : never;

/** Catches a share of another registry passed here by mistake. */
type NotAList<P> = { [A in keyof P]: P[A] extends readonly string[] ? never : A }[keyof P];

/** On a fault, adds one argument typed as the sentence that says why, which no call can pass. */
export type ListRefusal<P> = [NotAList<P>] extends [never]
  ? [WidenedList<P>] extends [never]
    ? [SharedValues<P> | RepeatedValues<P>] extends [never]
      ? []
      : [
          `${(SharedValues<P> | RepeatedValues<P>) & string} is declared twice: one module declares it once`,
        ]
    : [`${WidenedList<P> & string} is widened: its values must stay literal, as const`]
  : [`${NotAList<P> & string} is no list of names`];

/** A non-empty tuple, as `z.enum()` takes, once any module holds a name. */
export type NamesOf<V> = [V] extends [never] ? readonly [] : readonly [V, ...V[]];

/** Joins each module's names in the root's order. A name two modules hold fails to compile and throws at load. */
export function names<const P extends Record<string, readonly unknown[]>>(
  name: string,
  parts: P,
  ..._refused: ListRefusal<P>
): NamesOf<P[keyof P][number]> {
  const seen = new Map<string, string>();
  const all: unknown[] = [];
  for (const [part, values] of Object.entries(parts) as [string, readonly string[]][])
    for (const value of values) {
      const first = seen.get(value);
      if (first !== undefined)
        throw new Error(`${name}: ${value} is declared by ${first} and by ${part}`);
      seen.set(value, part);
      all.push(value);
    }
  const joined: readonly unknown[] = all;
  return joined as NamesOf<P[keyof P][number]>;
}
