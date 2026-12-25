import { expect, it } from "bun:test";
import { clipped } from "../../../src/common/clipped";

it("tells a text whole up to its bound, then its beginning, « … » counted", () => {
  expect(clipped("quatre", 6)).toBe("quatre");
  expect(clipped("quatre!", 6)).toBe("quatr…");
});

it("leaves out an emoji its bound would cut in two", () => {
  expect(clipped("quat😀!", 6)).toBe("quat…");
  expect(clipped("qua😀!!", 6)).toBe("qua😀…");
});
