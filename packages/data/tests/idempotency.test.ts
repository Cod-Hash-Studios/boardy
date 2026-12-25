import { afterEach, describe, expect, it } from "bun:test";
import { isUuid } from "@app/types";
import { createIdempotencyKeys, newIdempotencyKey, setRandomUUID } from "../src/idempotency";

/** A phone registers its own generator, since Hermes has no global `crypto`. */
describe("the idempotency key's generator", () => {
  afterEach(() => setRandomUUID(() => crypto.randomUUID()));

  it("makes a structured-field string of the platform's UUID by default", () => {
    const key = newIdempotencyKey();
    expect(key.startsWith('"') && key.endsWith('"')).toBe(true);
    expect(isUuid(key.slice(1, -1))).toBe(true);
  });

  it("takes the generator a runtime registers, for every action's keys", () => {
    let made = 0;
    setRandomUUID(() => `uuid-${++made}`);
    const keys = createIdempotencyKeys();
    expect(keys.keyFor({ title: "a" })).toBe('"uuid-1"');
    expect(keys.keyFor({ title: "a" })).toBe('"uuid-1"');
    expect(keys.keyFor({ title: "b" })).toBe('"uuid-2"');
  });
});

it("keeps one key for a file sent again, and gives another file its own", () => {
  const keys = createIdempotencyKeys();
  const image = (bytes: string) => ({ file: new Blob([bytes], { type: "image/png" }) });
  const [one, other] = [image("a"), image("b")];
  const first = keys.keyFor(one);
  expect(keys.keyFor({ ...one })).toBe(first);
  expect(keys.keyFor(other)).not.toBe(first);
});
