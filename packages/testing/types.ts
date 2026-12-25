/**
 * `expectType<Equal<A, B>>(true)` fails to compile unless `A` and `B` are one
 * type. `unassertedTests()` counts it, so such a test needs no runtime filler.
 */

export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export function expectType<T extends true>(_: T): void {}
