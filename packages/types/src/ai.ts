import { z } from "zod";
import type { AiCapability, AiFailure } from "./modules/ai/enums";

/**
 * What the AI door hands an adapter and what the adapter answers, in the
 * product's terms, never a vendor's.
 */

/** A choice is no adapter's: the door asks it as a structured answer. */
export type AiAdapterCapability = Exclude<AiCapability, "choice">;

/**
 * A capability whose vendor runs its own job. The door stores the job id
 * before any wait, so a restarted worker checks it instead of starting it again.
 */
export type AiLongRunCapability = "transcription";

export type AiImmediateCapability = Exclude<AiAdapterCapability, AiLongRunCapability>;

/** The door checks the callback's token before it believes anything the callback says. */
export interface AiRunCallback {
  url: string;
  token: string;
}

/** Times are milliseconds from the audio's start. */
export interface AiSegment {
  startMs: number;
  endMs: number;
  text: string;
}

/**
 * Each piece of material goes in its own message, never spliced into the
 * instructions, so the model does not take data for an order.
 */
export interface AiPrompt {
  instructions: string;
  material: readonly string[];
}

export interface AiRequests extends Record<AiAdapterCapability, unknown> {
  text: AiPrompt;
  /**
   * `schema` is strict: every object closed, every property required. The door
   * validates the answer again whatever the vendor promised.
   */
  structured: AiPrompt & { schema: Record<string, unknown>; schemaName: string };
  /** `audioUrl` is signed and short-lived. A `null` language lets the vendor detect it. */
  transcription: {
    audioUrl: string;
    mediaType: string;
    language: string | null;
    callback: AiRunCallback | null;
  };
}

/** What an adapter answers, before the door holds it to its task. */
export interface AiAnswers extends Record<AiAdapterCapability, unknown> {
  text: { text: string };
  /** Parsed but not yet validated. */
  structured: { value: unknown };
  /** `durationSeconds` is the length the vendor billed. */
  transcription: { segments: AiSegment[]; durationSeconds: number; language: string | null };
}

/** In the capability's unit. */
export interface AiUsage {
  in: number;
  out: number;
}

export interface AiCallLimits {
  maxOutput: number;
  /** A longer answer fails `oversized`. */
  answerBytes: number;
  /** Includes reading the answer. */
  deadlineMs: number;
}

export interface AiAdapterCall<C extends AiAdapterCapability> {
  endpoint: { baseUrl: string; apiKey: string };
  model: string;
  request: AiRequests[C];
  limits: AiCallLimits;
  settings: { temperature: number | null };
  signal?: AbortSignal;
}

/**
 * A failure is one of `AI_FAILURES`, never the vendor's error, whose body may
 * echo the prompt. The vendor's words stay out of the answer and of any log.
 */
export type AiAdapterResult<C extends AiAdapterCapability> =
  | {
      ok: true;
      answer: AiAnswers[C];
      /** `null` when the vendor reported nothing; the door then settles at its estimate. */
      usage: AiUsage | null;
      modelAnswered: string;
    }
  | {
      ok: false;
      failure: AiFailure;
      retryAfterMs: number | null;
      usage: AiUsage | null;
      /**
       * The vendor may bill a failed call that had begun answering or never answered in time.
       * Unknown usage is then settled at the reserved estimate.
       */
      mayHaveBilled?: true;
    };

export interface AiRunCall {
  endpoint: { baseUrl: string; apiKey: string };
  model: string;
  vendorJobId: string;
  limits: AiCallLimits;
  signal?: AbortSignal;
}

export type AiStartResult =
  | { ok: true; vendorJobId: string }
  | {
      ok: false;
      failure: AiFailure;
      retryAfterMs: number | null;
      /** `unknown` when no answer came, so the vendor may hold the job and the door never starts it again. */
      submitted: "no" | "unknown";
    };

/** `final` means the run itself failed. Otherwise only the check failed, and a later one may succeed. */
export type AiCheckResult<C extends AiLongRunCapability> =
  | { ok: true; state: "running" }
  | { ok: true; state: "done"; answer: AiAnswers[C]; usage: AiUsage; modelAnswered: string }
  | {
      ok: false;
      failure: AiFailure;
      retryAfterMs: number | null;
      usage: AiUsage | null;
      final: boolean;
    };

export interface AiLongRun<C extends AiLongRunCapability> {
  start: (call: AiAdapterCall<C>) => Promise<AiStartResult>;
  check: (call: AiRunCall) => Promise<AiCheckResult<C>>;
  /** Deletes the vendor's copy of a settled run. A vendor that keeps nothing answers `true`. */
  discard: (call: AiRunCall) => Promise<boolean>;
  /**
   * Reads only the token and job id from a callback, since the check asks the
   * vendor what came of the run. `null` for a body that is not the vendor's.
   */
  callbackOf: (body: string, headers: Headers) => { token: string; vendorJobId: string } | null;
}

/** Ends as a `text` call does, with the whole text, after handing each piece to `onPart`. */
export type AiTextStreamer = (
  call: AiAdapterCall<"text">,
  onPart: (text: string) => void,
) => Promise<AiAdapterResult<"text">>;

export type AiAdapter = {
  readonly [C in AiImmediateCapability]?: (call: AiAdapterCall<C>) => Promise<AiAdapterResult<C>>;
} & { readonly [C in AiLongRunCapability]?: AiLongRun<C> } & {
  readonly textStream?: AiTextStreamer;
};

/** A value an AI task proposes for a row, read by the review and applied by a person. */
export interface ProposalField {
  answer: z.ZodType<string | string[]>;
  /** Applied only when a person confirms it by name. Accepting the proposal alone leaves it out. */
  sensitive: boolean;
}

export type ProposedValues<Fs extends Record<string, ProposalField>> = {
  [K in keyof Fs]: z.infer<Fs[K]["answer"]>;
};

const typedAs = <T>(schema: z.ZodType): z.ZodType<T> => schema as z.ZodType<T>;

/**
 * What a person sends to accept a proposal: the values they edited, and the sensitive ones
 * they confirm as proposed. Zod cannot infer a shape built from entries, so it is typed by hand.
 *
 * @public A proposal task's accept route (the example's extraction).
 */
export function proposalDecisionSchema<const Fs extends Record<string, ProposalField>>(fields: Fs) {
  const order = Object.keys(fields) as (keyof Fs & string)[];
  const fieldOf = (name: keyof Fs & string) => fields[name] as ProposalField;
  const edits: z.ZodType<Partial<ProposedValues<Fs>>> = typedAs(
    z
      .strictObject(Object.fromEntries(order.map((field) => [field, fieldOf(field).answer])))
      .partial(),
  );
  const sensitive = order.filter((field) => fieldOf(field).sensitive);
  return z.strictObject({
    edits: edits.optional(),
    confirmed: z.array(z.enum(sensitive)).optional(),
  });
}
