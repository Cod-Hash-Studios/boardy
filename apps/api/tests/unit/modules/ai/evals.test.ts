import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { AiFailed, evalCases, runEvals, structuredTask } from "../../../../src/modules/ai";
import { PROBE_TASK, probePolicy } from "../../../helpers/ai";

/** Scored on what the task answered, a failure included. */
const task = structuredTask(
  {
    name: PROBE_TASK,
    prompt: { task: PROBE_TASK, version: 4, instructions: "Name the colour." },
    personalData: false,
    sends: ["note"],
    declines: ["unsure"],
    answer: z.strictObject({ colour: z.enum(["red", "blue"]) }),
  },
  probePolicy(),
);

const cases = evalCases(task, [
  {
    name: "a red thing",
    origin: "seed",
    material: { note: "a tomato" },
    checks: [
      { name: "answers", passes: (outcome) => "answer" in outcome },
      {
        name: "says red",
        passes: (outcome) => "answer" in outcome && outcome.answer.colour === "red",
      },
    ],
  },
  {
    name: "a thing of no colour",
    origin: "seed",
    material: { note: "glass" },
    checks: [{ name: "declines", passes: (outcome) => "declined" in outcome }],
  },
]);

describe("an eval run", () => {
  it("scores each check, by case, for the prompt version", async () => {
    const card = await runEvals(cases, async ({ note: material }) =>
      material === "a tomato"
        ? { answer: { colour: "blue" as const } }
        : { declined: "unsure" as const },
    );
    expect(card).toEqual({
      task: PROBE_TASK,
      promptVersion: 4,
      passed: 2,
      total: 3,
      cases: [
        { name: "a red thing", failed: ["says red"] },
        { name: "a thing of no colour", failed: [] },
      ],
    });
  });

  it("fails every check of a case whose call failed", async () => {
    const card = await runEvals(cases, async () => {
      throw new AiFailed("off_schema", null);
    });
    expect(card.cases[0]?.failed).toEqual(["answers", "says red"]);
    expect(card.passed).toBe(0);
  });
});
