import { expect, it } from "bun:test";
import { hashedId } from "../../../src/common/hashed-id";

// Kept to the letter: rows already written hold these ids, and one worked out otherwise is made again.
it("gives a text the id it always gave", () => {
  expect(hashedId("draw\u0000a")).toBe("03a326b1-9cea-8815-884f-dd3350f6fee5");
  expect(hashedId('["a",1]')).toBe("135f17a4-75a6-8afd-aeaf-3759ad2e45ad");
});
