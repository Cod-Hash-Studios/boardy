import { names } from "./registry";

/**
 * The task policy fails to compile without a line for each task. This lives apart from
 * `modules/ai/enums.ts` because the DTOs import that file, and a root there would form an import cycle.
 */
export const AI_TASKS = names("AI_TASKS", {});
export type AiTaskName = (typeof AI_TASKS)[number];
