import { expect, it } from "bun:test";
import { carriedOn } from "../../../../src/modules/versions/delivery";

type Baseline = ReturnType<typeof carriedOn>;

/** A board whose screens are delivered one by one, the sheet written again before each. */
function delivered(count: number, sheetBytes: number): Baseline {
  let baseline: Baseline | null = null;
  for (let at = 0; at < count; at++)
    baseline = carriedOn(baseline, {
      at: `2026-12-23T10:${String(at).padStart(2, "0")}:00.000Z`,
      by: null,
      screens: [
        {
          id: `s${at}`,
          title: "",
          path: `s${at}.html`,
          fileKey: "k" as never,
          sha256: "a",
          parts: [],
        },
      ],
      parts: [],
      sheet: { sha256: `sheet${at}`, text: String(at % 10).repeat(sheetBytes) },
    });
  if (!baseline) throw new Error("no delivery");
  return baseline;
}
const screensOf = ({ deliveries }: Baseline) =>
  deliveries.flatMap((one) => one.screens.map((screen) => screen.id));

it("HIS-08: carries on every screen's last delivery, with the sheet of each", () => {
  const baseline = delivered(40, 20_000);
  expect(screensOf(baseline)).toHaveLength(40);
  expect(Object.keys(baseline.sheets)).toHaveLength(40);
});

it("HIS-08: forgets the oldest once their sheets weigh too much to be read together", () => {
  const baseline = delivered(40, 249_000);
  expect(screensOf(baseline)).toEqual(Array.from({ length: 16 }, (_, at) => `s${39 - at}`));
  expect(Object.keys(baseline.sheets).sort()).toEqual(
    baseline.deliveries.map((one) => one.sheet ?? "").sort(),
  );
});

it("HIS-08: forgets the oldest once the parts their screens showed weigh too much", () => {
  const parts = Array.from({ length: 1000 }, (_, at) => ({
    path: `parts/p${at}.html`,
    fileKey: `o/${crypto.randomUUID()}/${crypto.randomUUID()}` as never,
    sha256: "a".repeat(64),
    sizeBytes: 1,
  }));
  let baseline: Baseline | null = null;
  for (let at = 0; at < 300; at++)
    baseline = carriedOn(baseline, {
      at: "2026-12-23T10:00:00.000Z",
      by: null,
      sheet: null,
      parts,
      screens: [
        {
          id: `s${at}`,
          title: "",
          path: `s${at}.html`,
          fileKey: "k" as never,
          sha256: "a",
          parts: [],
        },
      ],
    });
  expect(JSON.stringify(baseline).length).toBeLessThan(5_000_000);
  expect(baseline && screensOf(baseline)[0]).toBe("s299");
});
