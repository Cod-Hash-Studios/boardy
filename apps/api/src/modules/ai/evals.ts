import type { AiAnswer, StructuredTask } from "./tasks";

/**
 * The eval kit: per task, cases built from de-identified real failures, scored per prompt version.
 * A check is code, never a model's judgement, until an LLM judge is validated against human labels.
 *
 * Evals run on a change of prompt, model or policy line. They do not gate the suites.
 */

export type EvalOutcome<T, D extends string> = AiAnswer<T, D> | { failed: string };

export interface EvalCase<T, D extends string, F extends string = string> {
  name: string;
  /** The de-identified failure it reproduces, or a hand-written seed. */
  origin: string;
  /** One text per field its task sends. */
  material: Readonly<Record<F, string>>;
  checks: readonly { name: string; passes: (outcome: EvalOutcome<T, D>) => boolean }[];
}

export interface EvalCases<T, D extends string, F extends string = string> {
  task: StructuredTask<T, D, F>;
  cases: readonly EvalCase<T, D, F>[];
}

export function evalCases<T, D extends string, F extends string>(
  task: StructuredTask<T, D, F>,
  cases: readonly EvalCase<T, D, F>[],
): EvalCases<T, D, F> {
  return { task, cases };
}

export interface Scorecard {
  task: string;
  promptVersion: number;
  passed: number;
  total: number;
  cases: { name: string; failed: string[] }[];
}

/** `ask` is the door from an evals job, or a stand-in in a test. Cases run one after the other. */
export async function runEvals<T, D extends string, F extends string>(
  { task, cases }: EvalCases<T, D, F>,
  ask: (material: Readonly<Record<F, string>>) => Promise<NoInfer<AiAnswer<T, D>>>,
): Promise<Scorecard> {
  const scored: Scorecard["cases"] = [];
  let passed = 0;
  let total = 0;
  for (const { name, material, checks } of cases) {
    const outcome: EvalOutcome<T, D> = await ask(material).catch((error: unknown) => ({
      failed: error instanceof Error ? error.name : "failed",
    }));
    const failed = checks.filter((check) => !check.passes(outcome)).map((check) => check.name);
    passed += checks.length - failed.length;
    total += checks.length;
    scored.push({ name, failed });
  }
  return { task: task.name, promptVersion: task.prompt.version, passed, total, cases: scored };
}
