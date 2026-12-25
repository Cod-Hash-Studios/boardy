import type { DesignGroupDTO, DesignSurveyDTO } from "@app/types/modules/design/dto";
import { replacedName } from "@app/types/modules/design/inputs";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { folded } from "@app/utils/folded";
import { short } from "@/lib/tokens";

/**
 * What a person changed of a survey's lines, by the value each kept (`color #10241b`): the token
 * proposed for it is another on another page. Every line is taken else.
 */
export interface Choices {
  left: ReadonlySet<string>;
  /** Names of their own, without their dashes. */
  names: Readonly<Record<string, string>>;
}

/** A line's values as its choices name them: the one it keeps, then those it gathers. */
const keysOf = ({ kind, value, values }: DesignGroupDTO) => [
  `${kind} ${value}`,
  ...values.filter((one) => one.value !== value).map((one) => `${kind} ${one.value}`),
];

export const isTaken = (group: DesignGroupDTO, { left }: Choices) =>
  !keysOf(group).some((key) => left.has(key));

/** The lines one change applies, each with the values it replaces: what is sent, and what is shown first. */
export const takenOf = (groups: readonly DesignGroupDTO[], choices: Choices) =>
  groups
    .filter((group) => isTaken(group, choices))
    .slice(0, DESIGN_LIMITS.lines)
    .map((group) => ({
      group,
      from: group.values
        .map((one) => one.value)
        .filter((value) => value !== group.value)
        .slice(0, DESIGN_LIMITS.values),
    }));

export function taking(choices: Choices, group: DesignGroupDTO, taken: boolean): Choices {
  const [own = "", ...others] = keysOf(group);
  const left = new Set(choices.left);
  for (const key of [own, ...others]) left.delete(key);
  if (!taken) left.add(own);
  return { ...choices, left };
}

export function naming(choices: Choices, group: DesignGroupDTO, name: string): Choices {
  const [own = "", ...others] = keysOf(group);
  const kept = Object.entries(choices.names).filter(([key]) => !others.includes(key));
  return { ...choices, names: { ...Object.fromEntries(kept), [own]: name } };
}

/** One the sheet holds already has its name there. */
export function nameOf(group: DesignGroupDTO, { names }: Choices): string {
  const key = group.known ? undefined : keysOf(group).find((one) => one in names);
  return (key && names[key]) ?? short(group.token);
}

/** What is typed, as a token can be called: « Sous-bois » is `sous-bois`. */
export const typedName = (typed: string) =>
  folded(typed)
    .replaceAll(/\p{Diacritic}/gu, "")
    .replaceAll(/[\s_]+/g, "-")
    .slice(0, DESIGN_LIMITS.tokenName - 2);

interface SurveyLines {
  lines: { token: string; value: string; from: string[] }[];
  /** Why a line's name cannot be kept, by the token proposed. */
  wrong: ReadonlyMap<string, "badName" | "sameName">;
}

/** The lines taken, as the change is asked for (DSG-02). */
export function linesOf({ groups }: Pick<DesignSurveyDTO, "groups">, choices: Choices) {
  const taken = takenOf(groups, choices);
  const uses = new Map<string, number>();
  for (const { group } of taken) {
    const name = nameOf(group, choices);
    uses.set(name, (uses.get(name) ?? 0) + 1);
  }
  const wrong = new Map<string, "badName" | "sameName">();
  for (const { group } of taken) {
    const name = nameOf(group, choices);
    // One the sheet holds is called there as its author wished.
    if (!group.known && !/^[a-z][a-z0-9-]*$/.test(name)) wrong.set(group.token, "badName");
    else if ((uses.get(name) ?? 0) > 1) wrong.set(group.token, "sameName");
  }
  const lines = taken.map(({ group, from }) => ({
    token: `--${nameOf(group, choices)}`,
    value: group.value,
    from,
  }));
  return { lines, wrong } satisfies SurveyLines;
}

/** What a screen looks like once the lines taken are applied, laid over its page (DSG-20). */
export function effectOf(groups: readonly DesignGroupDTO[], choices: Choices): string {
  const given = takenOf(groups, choices).flatMap(({ group: { kind, value }, from }) =>
    from.map((one) => `${replacedName(kind, one)}:${value}`),
  );
  return `:root:root{${given.join(";")}}`;
}
