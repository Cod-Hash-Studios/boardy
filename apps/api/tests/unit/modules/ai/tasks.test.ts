import { describe, expect, it } from "bun:test";
import type { AiTaskName } from "@app/types";
import { z } from "zod";
import {
  promptFingerprint,
  repeatedSharedInstructions,
  SHARED_INSTRUCTIONS,
  systemInstructions,
} from "../../../../src/modules/ai/prompts";
import {
  ANSWER_LINE_MAX,
  choiceTask,
  strictnessProblems,
  structuredTask,
  textTask,
} from "../../../../src/modules/ai/tasks";
import { PROBE_LINE, PROBE_TASK, probePolicy } from "../../../helpers/ai";

const prompt = { task: PROBE_TASK, version: 1, instructions: "Extract." };
const policy = probePolicy();

describe("an answer schema", () => {
  it("is strict when every object is closed and every string and list bounded", () => {
    const schema = z.toJSONSchema(
      z.strictObject({ lines: z.array(z.string().max(80)).max(5), kind: z.enum(["a", "b"]) }),
      { io: "input" },
    );
    expect(strictnessProblems(schema)).toEqual([]);
  });

  it("refuses an open object, an optional field, a free string, a long string and an unbounded list", () => {
    const schema = z.toJSONSchema(
      z.object({
        maybe: z.string().max(10).optional(),
        free: z.string(),
        long: z.string().max(ANSWER_LINE_MAX + 1),
        many: z.array(z.string().max(10)),
      }),
      { io: "input" },
    );
    expect(strictnessProblems(schema)).toEqual([
      "# admits properties it does not name: build it with z.strictObject().",
      "#/maybe is optional: make it nullable, which a strict schema holds.",
      "#/free is a string of no bound or past 500: bound it with .max(), or ask for an array of lines.",
      "#/long is a string of no bound or past 500: bound it with .max(), or ask for an array of lines.",
      "#/many is a list of no bound: bound it with .max().",
    ]);
  });

  it("stops a task from being defined on a schema a vendor cannot hold strictly", () => {
    expect(() =>
      structuredTask(
        {
          name: PROBE_TASK,
          prompt,
          sends: ["note"],
          personalData: false,
          declines: [],
          answer: z.strictObject({ summary: z.string() }),
        },
        policy,
      ),
    ).toThrow("cannot be held strictly");
  });
});

describe("a structured answer", () => {
  const task = structuredTask(
    {
      name: PROBE_TASK,
      prompt,
      sends: ["note"],
      personalData: true,
      declines: ["no_content"],
      answer: z.strictObject({ summary: z.array(z.string().max(80)).max(3) }),
    },
    policy,
  );

  it("is the answer, or the reason it declined, never both and never neither", () => {
    expect(task.read({ answer: { summary: ["a"] }, declined: null })).toEqual({
      ok: true,
      value: { answer: { summary: ["a"] } },
    });
    expect(task.read({ answer: null, declined: "no_content" })).toEqual({
      ok: true,
      value: { declined: "no_content" },
    });
    expect(task.read({ answer: { summary: ["a"] }, declined: "no_content" })).toEqual({
      ok: false,
    });
    expect(task.read({ answer: null, declined: null })).toEqual({ ok: false });
  });

  it("refuses a reason its task does not list, and a field its schema does not name", () => {
    expect(task.read({ answer: null, declined: "tired" })).toEqual({ ok: false });
    expect(task.read({ answer: { summary: [], extra: 1 }, declined: null })).toEqual({ ok: false });
  });
});

describe("a closed choice", () => {
  const choicePolicy = probePolicy({ ...PROBE_LINE, capability: "choice" });
  const task = choiceTask(
    {
      name: PROBE_TASK,
      prompt,
      sends: ["note"],
      personalData: true,
      declines: [],
      choices: { draft: "draft", ready: "published" },
    },
    choicePolicy,
  );

  it("answers the value of the key the model named, and refuses a key outside its set", () => {
    expect(task.read({ answer: { key: "ready" }, declined: null })).toEqual({
      ok: true,
      value: { answer: "published" },
    });
    expect(task.read({ answer: { key: "published" }, declined: null })).toEqual({ ok: false });
  });

  it("is refused on a policy line of another capability", () => {
    expect(() =>
      choiceTask(
        {
          name: PROBE_TASK,
          prompt,
          sends: ["note"],
          personalData: true,
          declines: [],
          choices: { a: 1 },
        },
        policy,
      ),
    ).toThrow("The AI task probe.extract is choice, and its policy line is structured");
  });
});

describe("a task's personal data", () => {
  const closed = probePolicy({ ...PROBE_LINE, acceptsPersonalData: false });
  const definition = (personalData: boolean) => ({
    name: PROBE_TASK,
    prompt,
    sends: ["note"] as const,
    personalData,
    declines: [],
    answer: z.strictObject({ summary: z.array(z.string().max(80)).max(3) }),
  });

  it("stops a task sending personal data from being defined on a line that does not accept it", () => {
    expect(() => structuredTask(definition(true), closed)).toThrow(
      "The AI task probe.extract sends personal data, which its policy line does not accept",
    );
    expect(() =>
      textTask(
        { name: PROBE_TASK, prompt, sends: ["note"], personalData: true },
        probePolicy({ ...PROBE_LINE, capability: "text", acceptsPersonalData: false }),
      ),
    ).toThrow("sends personal data");
  });

  it("defines a task sending none on that line", () => {
    expect(structuredTask(definition(false), closed).personalData).toBe(false);
  });
});

describe("a task's prompt", () => {
  const define = (instructions: string, task = PROBE_TASK) =>
    textTask(
      {
        name: PROBE_TASK,
        prompt: { task, version: 1, instructions },
        sends: ["note"],
        personalData: false,
      },
      textPolicy,
    );
  const textPolicy = probePolicy({ ...PROBE_LINE, capability: "text" });

  it("writes only what is its own: the example's first prompt, which wrote the language and the decline, stops at its definition", () => {
    const first = [
      "You read one note a member of an organization wrote: its title, then its body.",
      "Summarise it in at most 5 short lines, each one sentence, in the language of the note.",
      "Suggest its status: draft if it reads unfinished, published if it reads ready to share, archived if it reads obsolete.",
      "Use only what the note says. If it holds nothing to summarise, decline with no_content.",
    ].join("\n");
    expect(repeatedSharedInstructions(first)).toEqual([
      "writes the language of the answer itself, which the shared instructions say (modules/ai/prompts.ts): remove it",
      "writes how to decline itself, which the shared instructions say (modules/ai/prompts.ts): remove it",
    ]);
    expect(() => define(first)).toThrow("writes the language of the answer itself");
    expect(() => define("Summarise the note in lines.")).not.toThrow();
  });

  it("is its task's, never another's", () => {
    expect(() => define("Summarise.", "other.summarise" as AiTaskName)).toThrow(
      "The AI task probe.extract is given the prompt of other.summarise.",
    );
  });

  it("opens with the shared instructions, its language a parameter", () => {
    const prompt = { task: PROBE_TASK, version: 1, instructions: "Summarise." };
    const system = systemInstructions(prompt, {
      declines: ["no_content"],
      language: { locale: "en" },
      sources: false,
    });
    expect(system.startsWith(SHARED_INSTRUCTIONS.role)).toBe(true);
    expect(system).toContain("decline with one of these reasons instead of answering: no_content.");
    expect(system).toContain("Write your answer in English.");
    expect(system.endsWith("\nSummarise.")).toBe(true);
    expect(promptFingerprint(prompt)).toMatch(/^[0-9a-f]{12}$/);
    expect(promptFingerprint({ ...prompt, instructions: "Summarise!" })).not.toBe(
      promptFingerprint(prompt),
    );
  });
});
