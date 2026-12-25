/**
 * The AI door and the task builders.
 * `@public` marks what a product's modules call, kept while no module calls it yet.
 */
export { checkAiPolicy } from "./boot";
export {
  /** @public A fork's eval cases. */
  type EvalCase,
  /** @public */
  type EvalCases,
  /** @public */
  type EvalOutcome,
  evalCases,
  runEvals,
  /** @public */
  type Scorecard,
} from "./evals";
export { aiJob } from "./jobs";
export type {
  /** @public */
  AiPolicyLine,
} from "./policy";
export type {
  /** @public */
  AiTaskPrompt,
  /** @public */
  AnswerLanguage,
} from "./prompts";
export {
  /** @public */
  abandonProposal,
  aiAcceptance,
  decideProposal,
  /** @public */
  deleteSubject,
  /** @public */
  failProposal,
  getProposal,
  listProposals,
  type ProposalDecision,
  /** @public */
  proposalToRun,
  requestProposal,
  /** @public */
  toProposalDTO,
} from "./proposals";
export {
  /** @public */
  type AiRunDoor,
  type AiRunOutcome,
  type AiRunSettler,
  type AiRunTaskName,
  /** @public */
  aiRunDoor,
  aiRunSettlers,
  createAiRunDoor,
  type RunDeps,
} from "./runs";
export {
  /** @public */
  type AiCaller,
  /** @public */
  type AiDoor,
  AiFailed,
  AiRefused,
  /** @public */
  ai,
  aiMonthlyTotals,
  createAiDoor,
  type DoorDeps,
} from "./service";
export { type StreamedRequest, streamedRequest } from "./streamed";
export {
  /** @public A fork's AI tasks are written in these. */
  type AiAnswer,
  /** @public */
  type AiTask,
  /** @public */
  choiceTask,
  /** @public */
  type ProposalTask,
  proposalTask,
  /** @public */
  type StructuredTask,
  structuredTask,
  /** @public */
  type TextTask,
  /** @public */
  type TranscriptionTask,
  textTask,
  transcriptionTask,
} from "./tasks";
export { admitAiRequest } from "./throttle";
