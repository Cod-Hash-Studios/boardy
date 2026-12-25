import type { AiTaskName, ProposalField } from "@app/types";
import type { AiCapability } from "@app/types/modules/ai/enums";
import { z } from "zod";
import type { ProposalSubjectType } from "../../db/tables";
import { AI_POLICY, type AiPolicy, policyLines } from "./policy";
import { type AiTaskPrompt, repeatedSharedInstructions } from "./prompts";

/**
 * The task builders. Code holds each answer to a schema or a closed set, and a decline to a closed
 * reason, so the person reads the product's sentence, never the model's.
 *
 * A task is checked against the policy at import, so a contradiction stops the process at boot.
 */

/**
 * Only a builder gives a task this brand, so the door sees only checked tasks. A cast to a task is
 * refused outside this file.
 */
declare const DEFINED: unique symbol;

interface Defined {
  readonly [DEFINED]: true;
}

interface TaskBase<D extends string, F extends string> {
  name: AiTaskName;
  prompt: AiTaskPrompt;
  /** Each field is its own message, in this order. The door refuses any other field. */
  sends: readonly [F, ...F[]];
  /** The policy line must then set `acceptsPersonalData`. */
  personalData: boolean;
  /** Empty for a task that always answers. */
  declines: readonly D[];
}

export type AiAnswer<T, D extends string> = { answer: T } | { declined: D };

export interface StructuredTask<T, D extends string, F extends string = string>
  extends TaskBase<D, F>,
    Defined {
  capability: "structured" | "choice";
  /** Validates the model's JSON again, whatever the vendor's decoding promised. */
  read: (value: unknown) => { ok: true; value: AiAnswer<T, D> } | { ok: false };
  schema: Record<string, unknown>;
  schemaName: string;
}

export interface TextTask<F extends string = string> extends TaskBase<never, F>, Defined {
  capability: "text";
}

export type AiTask = StructuredTask<unknown, string> | TextTask;

/**
 * A long run (`./runs.ts`). The vendor fetches the audio from a signed URL. No text is sent, so its
 * prompt holds no instructions and only its version reaches the ledger.
 */
export interface TranscriptionTask
  extends Omit<TaskBase<never, string>, "sends" | "declines">,
    Defined {
  capability: "transcription";
}

export type MaterialOf<T> = T extends { sends: readonly (infer F extends string)[] }
  ? Readonly<Record<F, string>>
  : never;

/** A longer text is asked for as an array of bounded lines, so an invented line is one entry to drop. */
export const ANSWER_LINE_MAX = 500;

/** Flags an open object, an optional property, or an unbounded string or list. */
export function strictnessProblems(schema: unknown, at = "#"): string[] {
  if (typeof schema !== "object" || schema === null) return [];
  const node = schema as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of ["anyOf", "oneOf", "allOf"] as const)
    if (Array.isArray(node[key]))
      (node[key] as unknown[]).forEach((branch, i) => {
        problems.push(...strictnessProblems(branch, `${at}/${key}/${i}`));
      });
  if (node.type === "object") {
    const properties = (node.properties ?? {}) as Record<string, unknown>;
    if (node.additionalProperties !== false)
      problems.push(`${at} admits properties it does not name: build it with z.strictObject().`);
    const required = new Set((node.required ?? []) as string[]);
    for (const [key, value] of Object.entries(properties)) {
      if (!required.has(key))
        problems.push(`${at}/${key} is optional: make it nullable, which a strict schema holds.`);
      problems.push(...strictnessProblems(value, `${at}/${key}`));
    }
  }
  if (node.type === "string" && !Array.isArray(node.enum)) {
    if (typeof node.maxLength !== "number" || node.maxLength > ANSWER_LINE_MAX)
      problems.push(
        `${at} is a string of no bound or past ${ANSWER_LINE_MAX}: bound it with .max(), or ask for an array of lines.`,
      );
  }
  if (node.type === "array") {
    if (typeof node.maxItems !== "number")
      problems.push(`${at} is a list of no bound: bound it with .max().`);
    problems.push(...strictnessProblems(node.items, `${at}[]`));
  }
  return problems;
}

function checkPrompt(name: AiTaskName, prompt: AiTaskPrompt, sends: readonly string[]): void {
  if (new Set(sends).size !== sends.length)
    throw new Error(`The AI task ${name} names a field it sends twice: ${sends.join(", ")}.`);
  if (prompt.task !== name)
    throw new Error(`The AI task ${name} is given the prompt of ${prompt.task}.`);
  const repeated = repeatedSharedInstructions(prompt.instructions);
  if (repeated.length > 0)
    throw new Error(
      `The prompt of the AI task ${name}:\n${repeated.map((problem) => `  • ${problem}`).join("\n")}`,
    );
}

function checkAgainstPolicy(
  name: AiTaskName,
  capability: AiCapability,
  personalData: boolean,
  policy: AiPolicy,
): void {
  const line = policyLines(policy)[name];
  if (!line) return;
  if (line.capability !== capability)
    throw new Error(
      `The AI task ${name} is ${capability}, and its policy line is ${line.capability} (modules/ai/policy.ts).`,
    );
  if (personalData && !line.acceptsPersonalData)
    throw new Error(
      `The AI task ${name} sends personal data, which its policy line does not accept (acceptsPersonalData, modules/ai/policy.ts).`,
    );
}

/** Nullable both ways, since a strict schema cannot hold an optional property. */
function envelopeOf<S extends z.ZodType, D extends string>(answer: S, declines: readonly D[]) {
  const [first, ...rest] = declines;
  const declined = first === undefined ? z.null() : z.union([z.null(), z.enum([first, ...rest])]);
  // The answer's branch first, since the dev stand-in answers the first branch.
  return z.strictObject({ answer: z.union([answer, z.null()]), declined });
}

/** The task's name in the characters a vendor accepts. */
const schemaNameOf = (task: string) => task.replace(/[^a-zA-Z0-9_-]/g, "_");

function structured<S extends z.ZodType, T, D extends string, F extends string>(
  definition: TaskBase<D, F> & { capability: "structured" | "choice"; answer: S },
  map: (value: z.infer<S>) => T,
  policy: AiPolicy,
): StructuredTask<T, D, F> {
  checkPrompt(definition.name, definition.prompt, definition.sends);
  checkAgainstPolicy(definition.name, definition.capability, definition.personalData, policy);
  const envelope = envelopeOf(definition.answer, definition.declines);
  // `z.object()` strips an unknown property where the vendor would refuse it, so only
  // `z.strictObject()` is closed on both sides.
  const schema = z.toJSONSchema(envelope, { io: "input" }) as Record<string, unknown>;
  const problems = strictnessProblems(schema);
  if (problems.length > 0)
    throw new Error(
      `The answer schema of the AI task ${definition.name} cannot be held strictly:\n${problems.map((p) => `  • ${p}`).join("\n")}`,
    );
  const { answer: _answer, ...task } = definition;
  return {
    ...(task as typeof task & Defined),
    schema,
    schemaName: schemaNameOf(definition.name),
    read: (value) => {
      const parsed = envelope.safeParse(value);
      if (!parsed.success) return { ok: false };
      const { answer, declined } = parsed.data as { answer: z.infer<S> | null; declined: D | null };
      // An answer that also declines is no answer.
      if ((answer === null) === (declined === null)) return { ok: false };
      return {
        ok: true,
        value: declined !== null ? { declined } : { answer: map(answer as z.infer<S>) },
      };
    },
  };
}

/** Every object, string and list of the schema must be bounded. */
export function structuredTask<
  S extends z.ZodType,
  D extends string = never,
  const F extends string = string,
>(
  definition: TaskBase<D, F> & { answer: S },
  policy: AiPolicy = AI_POLICY,
): StructuredTask<z.infer<S>, D, F> & { capability: "structured" } {
  return {
    ...structured({ ...definition, capability: "structured" }, (value) => value, policy),
    capability: "structured",
  };
}

/** The model names a key and the code maps it to its value. A key outside the set fails `off_schema`. */
export function choiceTask<
  const K extends string,
  V,
  D extends string = never,
  const F extends string = string,
>(
  definition: TaskBase<D, F> & { choices: Record<K, V> },
  policy: AiPolicy = AI_POLICY,
): StructuredTask<V, D, F> & { capability: "choice" } {
  const keys = Object.keys(definition.choices) as K[];
  const [first, ...rest] = keys;
  if (first === undefined) throw new Error(`The AI task ${definition.name} offers no choice.`);
  const { choices, ...task } = definition;
  return {
    ...structured(
      { ...task, capability: "choice", answer: z.strictObject({ key: z.enum([first, ...rest]) }) },
      ({ key }) => choices[key as K],
      policy,
    ),
    capability: "choice",
  };
}

export function textTask<const F extends string>(
  definition: Omit<TaskBase<never, F>, "declines">,
  policy: AiPolicy = AI_POLICY,
): TextTask<F> {
  checkPrompt(definition.name, definition.prompt, definition.sends);
  checkAgainstPolicy(definition.name, "text", definition.personalData, policy);
  return {
    ...(definition as typeof definition & Defined),
    capability: "text",
    declines: [],
  };
}

type QuotedValues<Fs extends Record<string, ProposalField>> = {
  [K in keyof Fs]: { value: z.infer<Fs[K]["answer"]>; quote: string };
};

/** Its output lands as a proposal through `ai.propose()`, never in the row. */
export interface ProposalTask<
  Fs extends Record<string, ProposalField> = Record<string, ProposalField>,
  D extends string = string,
  F extends string = string,
> extends StructuredTask<QuotedValues<Fs>, D, F> {
  capability: "structured";
  proposal: {
    /** The table's `proposalSubject` (`db/tables.ts`). */
    subject: ProposalSubjectType;
    fields: Fs;
    /** In the order the review shows them. */
    order: readonly (keyof Fs & string)[];
  };
}

const typedAs = <T>(schema: z.ZodType): z.ZodType<T> => schema as z.ZodType<T>;

export function proposalTask<
  const Fs extends Record<string, ProposalField>,
  D extends string = never,
  const F extends string = string,
>(
  definition: TaskBase<D, F> & { subject: ProposalSubjectType; fields: Fs },
  policy: AiPolicy = AI_POLICY,
): ProposalTask<Fs, D, F> {
  const { subject, fields, ...task } = definition;
  const order = Object.keys(fields) as (keyof Fs & string)[];
  const fieldOf = (name: keyof Fs & string): ProposalField => fields[name] as ProposalField;
  if (order.length === 0) throw new Error(`The AI task ${definition.name} proposes no field.`);
  // Zod cannot infer a shape built from entries, so these are typed by hand.
  const quoted: z.ZodType<QuotedValues<Fs>> = typedAs(
    z.strictObject(
      Object.fromEntries(
        order.map((field) => [
          field,
          z.strictObject({ value: fieldOf(field).answer, quote: z.string().max(ANSWER_LINE_MAX) }),
        ]),
      ),
    ),
  );
  return {
    ...structured({ ...task, capability: "structured", answer: quoted }, (value) => value, policy),
    capability: "structured",
    proposal: {
      subject,
      fields,
      order,
    },
  };
}

/** Its policy line must set `runDeadlineMs`. */
export function transcriptionTask(
  definition: Omit<TaskBase<never, string>, "sends" | "declines">,
  policy: AiPolicy = AI_POLICY,
): TranscriptionTask {
  checkPrompt(definition.name, definition.prompt, []);
  checkAgainstPolicy(definition.name, "transcription", definition.personalData, policy);
  if (policyLines(policy)[definition.name]?.limits.runDeadlineMs === undefined)
    throw new Error(
      `The AI task ${definition.name} is a long run, and its policy line bounds no run: give it limits.runDeadlineMs.`,
    );
  return { ...(definition as typeof definition & Defined), capability: "transcription" };
}
