import { describe, expect, it } from "bun:test";
import { aReference } from "@app/types/modules/library/testing";
import type { StartReference } from "@app/types/modules/start/dto";
import { wallOf } from "@/modules/start/lib/wall";

const cards = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, at) => aReference(`page-${from + at}`));
const attached = (picture: string): StartReference => ({
  kind: "library",
  id: crypto.randomUUID(),
  picture,
  keep: [],
});
const ids = (wall: ReturnType<typeof wallOf>) => wall.map(({ id }) => id);

describe("the start's wall", () => {
  it("STA-26: opens on the nearest, then goes on with others, each once", () => {
    const wall = ids(wallOf(cards(5, 8), cards(0, 10), []));
    expect(wall.slice(0, 3)).toEqual(["page-5", "page-6", "page-7"]);
    expect(wall.toSorted()).toEqual(ids(cards(0, 10)).toSorted());
  });

  it("STA-29: holds what was attached on the home, however far from the words", () => {
    const wall = ids(wallOf(cards(0, 60), cards(0, 120), [attached("page-119")]));
    expect(wall).toHaveLength(41);
    expect(wall.at(-1)).toBe("page-119");
  });
});
