import { describe, expect, it } from "bun:test";
import { folded } from "../src/folded";

describe("folded", () => {
  it("sets case and accents aside, however the accent is written", () => {
    expect(folded("Réglages")).toBe("reglages");
    expect(folded("Re\u0301glages")).toBe("reglages");
  });

  it("keeps the length of what a keyboard writes, so a place found is a place in the text", () => {
    const text = "Çà et là, l'Été d'Aÿ";
    expect(folded(text)).toHaveLength(text.length);
  });
});
