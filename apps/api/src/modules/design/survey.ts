import type { DesignGroupDTO } from "@app/types/modules/design/dto";
import { DESIGN_KINDS, type DesignKind } from "@app/types/modules/design/enums";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { distance, type Lab, labOf, nameOf } from "./color";
import { type SheetToken, standsFor, writtenOf } from "./tokens";
import { valuesOf } from "./values";

interface Tally {
  key: string;
  uses: number;
  translucent: number;
  files: Set<string>;
}

/** A value kept, and those close enough to become it. */
interface Group {
  key: string;
  at: Lab;
  token: string | null;
  members: Tally[];
}

/** Each distinct value the files write in full, the most used first. */
function tallyOf(files: ReadonlyMap<string, string>): Record<DesignKind, Tally[]> {
  const found = {
    color: new Map<string, Tally>(),
    size: new Map<string, Tally>(),
    radius: new Map<string, Tally>(),
  };
  for (const [path, html] of files) {
    for (const { kind, key, alpha } of valuesOf(html)) {
      const one = found[kind].get(key) ?? { key, uses: 0, translucent: 0, files: new Set() };
      one.uses++;
      if (alpha < 1) one.translucent++;
      one.files.add(path);
      found[kind].set(key, one);
    }
  }
  // Of two used alike, one order whatever the files': the survey asked again answers the same.
  const ranked = (all: Map<string, Tally>) =>
    [...all.values()].sort((a, b) => b.uses - a.uses || (a.key < b.key ? -1 : 1));
  return { color: ranked(found.color), size: ranked(found.size), radius: ranked(found.radius) };
}

/** Where a value stands among its kind's. */
const placeOf = (kind: DesignKind, key: string): Lab =>
  kind === "color" ? labOf(key) : [Number(key), 0, 0];

/** How far a value is from the one kept, in its kind's own measure. */
const farOf = (kind: DesignKind, kept: Lab, one: Lab): number =>
  distance(kept, one) / (kind === "color" ? 1 : kept[0]);

const nearOf = (kind: DesignKind) =>
  kind === "color" ? DESIGN_LIMITS.colorDistance : DESIGN_LIMITS.lengthDistance;

/**
 * Around the sheet's tokens first, then the most used values: what is kept is what most files show.
 * Each is compared with every group, so a file of nothing but colours is gathered no further than
 * its most used.
 */
function grouped(kind: DesignKind, tallies: readonly Tally[], tokens: readonly SheetToken[]) {
  const groups: Group[] = [];
  for (const token of tokens) {
    const worth = standsFor(token);
    if (worth?.kind === kind && !groups.some((group) => group.key === worth.key))
      groups.push({
        key: worth.key,
        at: placeOf(kind, worth.key),
        token: token.name,
        members: [],
      });
  }
  for (const tally of tallies.slice(0, DESIGN_LIMITS.gathered)) {
    const at = placeOf(kind, tally.key);
    const [nearest] = groups
      .map((group) => ({ group, far: farOf(kind, group.at, at) }))
      .filter(({ far }) => far <= nearOf(kind))
      .sort((x, y) => x.far - y.far);
    if (nearest) nearest.group.members.push(tally);
    else groups.push({ key: tally.key, at, token: null, members: [tally] });
  }
  return groups;
}

/** What a value is called when nobody named it. */
function calledOf(kind: DesignKind, key: string): string {
  if (kind === "color") return nameOf(key);
  if (kind === "size") return `text-${key.replace(".", "-")}`;
  return Number(key) >= PILL ? "radius-full" : `radius-${key.replace(".", "-")}`;
}
/** Past it, a corner is a half circle whatever the box. */
const PILL = 500;

export interface Survey {
  distinct: Record<DesignKind, number>;
  groups: DesignGroupDTO[];
}

/**
 * The values the files write in full, gathered into the fewest tokens that change nothing anyone
 * would see: each group says every value it takes, how often and where. A value alone of its kind
 * and written once is counted, never proposed.
 */
export function surveyOf(
  files: ReadonlyMap<string, string>,
  tokens: readonly SheetToken[],
): Survey {
  const tallies = tallyOf(files);
  const all = [...files.values()].join("\n");
  const taken = new Set([
    ...tokens.map((token) => token.name),
    ...[...all.matchAll(/--[\w-]+/g)].map(([name]) => name),
  ]);
  const free = (called: string) => {
    let name = `--${called}`;
    for (let n = 2; taken.has(name); n++) name = `--${called}-${n}`;
    taken.add(name);
    return name;
  };
  const groups = DESIGN_KINDS.flatMap((kind) =>
    grouped(kind, tallies[kind], tokens)
      .map((group) => ({
        ...group,
        uses: group.members.reduce((sum, one) => sum + one.uses, 0),
        translucent: group.members.reduce((sum, one) => sum + one.translucent, 0),
      }))
      .filter(({ token, uses, translucent }) => uses > translucent && (token !== null || uses > 1))
      .sort((a, b) => b.uses - a.uses || (a.key < b.key ? -1 : 1))
      .map(({ key, at, token, members, uses, translucent }) => ({
        kind,
        token: token ?? free(calledOf(kind, key)),
        value: writtenOf(kind, key),
        known: token !== null,
        uses,
        translucent,
        files: [...new Set(members.flatMap((one) => [...one.files]))].sort(),
        values: members.map((one) => ({ value: writtenOf(kind, one.key), uses: one.uses })),
        farthest: rounded(
          Math.max(...members.map((one) => farOf(kind, at, placeOf(kind, one.key)))),
        ),
      })),
  );
  return {
    distinct: {
      color: tallies.color.length,
      size: tallies.size.length,
      radius: tallies.radius.length,
    },
    groups,
  };
}

const rounded = (value: number) => Math.round(value * 1000) / 1000;
