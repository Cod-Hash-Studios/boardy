/** A separate list of names beside the map would be a second copy that drifts. */
export function keysOf<const T extends Record<string, unknown>>(
  registry: T,
): readonly [keyof T & string, ...(keyof T & string)[]] {
  return Object.keys(registry) as [keyof T & string, ...(keyof T & string)[]];
}
