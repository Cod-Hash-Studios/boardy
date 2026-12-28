import type { LocalRun, LocalRunFault, LocalRunMoment } from "@app/types/modules/agents/local";
import { personsWords } from "@/lib/agent-words";

/** What an agent of this machine is at, read from the moments of its run. */

type Did = Extract<LocalRunMoment, { kind: "did" }>;
const isDid = (one: LocalRunMoment): one is Did => one.kind === "did";

/** What each of the connector's tools is, to somebody who looks at the board. */
const DOING = {
  write: "drawing",
  replace: "drawing",
  design: "drawing",
  draw: "drawing",
  arrange: "arranging",
  move: "arranging",
  look: "checking",
  references: "references",
  pin: "references",
} as const;
export type Doing = (typeof DOING)[keyof typeof DOING] | "reading";
const isKnown = (tool: string): tool is keyof typeof DOING => Object.hasOwn(DOING, tool);

/** Since the person last asked: a conversation goes on over several runs. */
const sinceAsked = ({ moments }: LocalRun) =>
  moments.slice(moments.findLastIndex(({ kind }) => kind === "asked") + 1);

/** The person's own tool it uses, from its call to what it does next; `null` while it uses none. */
export function usedOf(run: LocalRun): string | null {
  const last = sinceAsked(run).at(-1);
  return last?.kind === "used" ? last.tool : null;
}

/** What it does, and the screen it does it to, by its file. With nothing done yet, it reads the board. */
export function doingOf(run: LocalRun): { doing: Doing; screen: string | null } {
  const did = sinceAsked(run).findLast(isDid);
  return {
    doing: did && isKnown(did.tool) ? DOING[did.tool] : "reading",
    screen: did?.screens.at(-1) ?? null,
  };
}

/** The file of the screen it wrote or looked at last, while it draws: its light stands there. */
export function lightOf(run: LocalRun | null): string | null {
  if (!run?.running) return null;
  const did = sinceAsked(run).findLast((one): one is Did => isDid(one) && one.screens.length > 0);
  return did?.screens.at(-1) ?? null;
}

/** Its last words, and how it ended; `null` while it draws. */
export function endOf(run: LocalRun) {
  const moments = sinceAsked(run);
  const ended = moments.findLast((one) => one.kind === "ended");
  if (run.running || !ended) return null;
  const said = moments.findLast((one) => one.kind === "said" && !one.thought);
  return { fault: ended.fault, said: said?.kind === "said" ? said.text : null };
}

/** One thing it did, its neighbours alike made one: a page drawn in five writes is drawn once. */
export type Deed =
  | { readonly kind: "thought" | "said"; readonly text: string }
  | { readonly kind: "used"; readonly tool: string }
  | { readonly kind: "did"; readonly doing: Doing; readonly screens: readonly string[] };

/** What the person asked, how it went, and what came of it. */
export interface Exchange {
  readonly asked: string;
  readonly deeds: readonly Deed[];
  /** Its last words, once it ended. */
  readonly answer: string | null;
  readonly questions: readonly string[];
  /** `undefined` while it goes on. */
  readonly fault: LocalRunFault | "stopped" | null | undefined;
}

function deedOf(one: LocalRunMoment): Deed | null {
  if (one.kind === "said") return { kind: one.thought ? "thought" : "said", text: one.text };
  if (one.kind === "used") return { kind: "used", tool: one.tool };
  if (one.kind !== "did") return null;
  return {
    kind: "did",
    doing: isKnown(one.tool) ? DOING[one.tool] : "reading",
    screens: one.screens,
  };
}

function withDeed(deeds: readonly Deed[], next: Deed): readonly Deed[] {
  const last = deeds.at(-1);
  if (last?.kind === "used" && next.kind === "used" && last.tool === next.tool) return deeds;
  if (last?.kind !== "did" || next.kind !== "did" || last.doing !== next.doing)
    return [...deeds, next];
  return [
    ...deeds.slice(0, -1),
    { ...last, screens: [...new Set([...last.screens, ...next.screens])] },
  ];
}

/** The whole conversation, a question and its answer at a time. */
export function exchangesOf({ moments }: LocalRun): Exchange[] {
  const all: Exchange[] = [];
  for (const one of moments) {
    if (one.kind === "asked") {
      const asked = personsWords(one.words);
      all.push({ asked, deeds: [], answer: null, questions: [], fault: undefined });
      continue;
    }
    // The oldest moments of a long one are gone, its question with them.
    const last = all.pop() ?? {
      asked: "",
      deeds: [],
      answer: null,
      questions: [],
      fault: undefined,
    };
    if (one.kind === "wondered") {
      const questions = one.questions.map(({ ask }) => ask);
      all.push({ ...last, answer: one.understood, questions });
    } else if (one.kind === "ended") {
      const at = last.deeds.findLastIndex(({ kind }) => kind === "said");
      const said = last.deeds[at];
      all.push({
        ...last,
        fault: one.fault,
        ...(last.answer === null && said?.kind === "said"
          ? { answer: said.text, deeds: last.deeds.toSpliced(at, 1) }
          : {}),
      });
    } else {
      const deed = deedOf(one);
      all.push(deed ? { ...last, deeds: withDeed(last.deeds, deed) } : last);
    }
  }
  return all;
}

/** How many screens an exchange drew. */
export const drawnIn = (deeds: readonly Deed[]): number =>
  new Set(
    deeds.flatMap((one) => (one.kind === "did" && one.doing === "drawing" ? one.screens : [])),
  ).size;
