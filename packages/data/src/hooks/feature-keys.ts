/** The feature's name comes first, so TanStack's prefix matching stays inside it. */
type KeyOf<M extends string> = readonly [M, ...unknown[]];

/**
 * Every key starts with `all`, nested groups included, or it would be invalidated with another feature.
 * Use with `satisfies`, which keeps each key's literal tuple.
 */
export type FeatureKeys<M extends string> = {
  readonly all: readonly [M];
  readonly [key: string]: KeyOf<M> | ((...args: never[]) => KeyOf<M>) | FeatureGroup<M>;
};
type FeatureGroup<M extends string> = {
  readonly [key: string]: KeyOf<M> | ((...args: never[]) => KeyOf<M>) | FeatureGroup<M>;
};
