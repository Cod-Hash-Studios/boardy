import type { LocalRun, LocalRunMoment } from "@app/types/modules/agents/local";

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
type Doing = (typeof DOING)[keyof typeof DOING] | "reading";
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
  const said = moments.findLast((one) => one.kind === "said");
  return { fault: ended.fault, said: said?.text ?? null };
}
