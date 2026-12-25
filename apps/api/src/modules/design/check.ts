import type { DesignCheckDTO } from "@app/types/modules/design/dto";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { distance, labOf } from "./color";
import { taking } from "./rewrite";
import { type SheetToken, worthNamed, writtenOf } from "./tokens";
import { type Value, valuesOf } from "./values";

type Held = DesignCheckDTO["files"][number]["held"];

/** The colours of one file told by how they look, the first written: past them, by their value alone. */
const LOOKED_AT = 1000;

/**
 * What a file writes in full though a token holds it: a colour no one would tell from the token's, a
 * text size or a corner equal to it. A colour with an opacity is another. A token a theme changes
 * counts too, by what it is worth outside any: the value written in its place ignores the theme.
 */
export function heldBy(html: string, tokens: readonly SheetToken[]): Held {
  // Of two tokens worth the same, the first of the sheet.
  const worths = new Map<string, string>();
  const colors: { name: string; lab: ReturnType<typeof labOf> }[] = [];
  for (const { name, value } of tokens) {
    const worth = worthNamed(name, value);
    if (!worth || worths.has(taking(worth.kind, worth.key))) continue;
    worths.set(taking(worth.kind, worth.key), name);
    if (worth.kind === "color") colors.push({ name, lab: labOf(worth.key) });
  }
  let looked = 0;
  const tokenOf = ({ kind, key }: Value): string | undefined => {
    const exact = worths.get(taking(kind, key));
    if (exact || kind !== "color" || ++looked > LOOKED_AT) return exact;
    const lab = labOf(key);
    let nearest: string | undefined;
    let least = Number.POSITIVE_INFINITY;
    for (const one of colors) {
      const far = distance(one.lab, lab);
      if (far > DESIGN_LIMITS.colorDistance || far >= least) continue;
      least = far;
      nearest = one.name;
    }
    return nearest;
  };
  const found = new Map<string, Map<string, number>>();
  const judged = new Map<string, string | undefined>();
  for (const value of valuesOf(html)) {
    if (value.alpha < 1) continue;
    const one = taking(value.kind, value.key);
    if (!judged.has(one)) judged.set(one, tokenOf(value));
    const token = judged.get(one);
    if (!token) continue;
    const values = found.get(token) ?? new Map<string, number>();
    const written = writtenOf(value.kind, value.key);
    values.set(written, (values.get(written) ?? 0) + 1);
    found.set(token, values);
  }
  return [...found].map(([token, values]) => ({
    token,
    values: [...values].map(([value, uses]) => ({ value, uses })),
  }));
}
