import fc from "fast-check";
import type { RecordStore, Source } from "../../src/model/record-store";

export interface Shape {
  readonly id: string;
  readonly typeName: "shape";
  readonly x: number;
  readonly y: number;
  readonly label?: string;
}

export const IDS = ["a", "b", "c", "d"];

export type Act =
  | { readonly kind: "put"; readonly shape: Shape }
  | { readonly kind: "remove"; readonly id: string };

/** Few ids and few values, so that acts meet on the same record and undo each other by chance. */
export const shape: fc.Arbitrary<Shape> = fc.record(
  {
    id: fc.constantFrom(...IDS),
    typeName: fc.constant("shape" as const),
    x: fc.integer({ min: 0, max: 3 }),
    y: fc.integer({ min: 0, max: 3 }),
    label: fc.constantFrom("one", "two"),
  },
  { requiredKeys: ["id", "typeName", "x", "y"] },
);

export const act: fc.Arbitrary<Act> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("put" as const), shape }) },
  fc.record({ kind: fc.constant("remove" as const), id: fc.constantFrom(...IDS) }),
);

export function play(store: RecordStore<Shape>, acts: readonly Act[], source?: Source): void {
  store.transact(() => {
    for (const one of acts) {
      if (one.kind === "put") store.put([one.shape]);
      else store.remove([one.id]);
    }
  }, source);
}

/** The store's records by id, whatever order they came in. */
export function held(store: RecordStore<Shape>): Record<string, Shape> {
  return Object.fromEntries([...store.values()].map((one) => [one.id, one]));
}
