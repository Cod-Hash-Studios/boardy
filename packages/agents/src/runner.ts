import { hostedAgentSchema } from "@app/types/modules/hosted/dto";
import { beginHostedSignInSchema, hostedRunInputSchema } from "@app/types/modules/hosted/inputs";
import { z } from "zod";

/** What the API and the runner say to each other (`apps/runner`, docs/features/hosted/). */

/** A person, to the runner: the fingerprint their folder is named by, and nothing else of theirs. */
export const PERSON_KEY = /^[0-9a-f]{64}$/;

export const runnerSignInSchema = beginHostedSignInSchema;

/** What came of a code: `incomplete`, the same sign-in waits for the whole of it. */
export const runnerCodeAnswerSchema = z.discriminatedUnion("accepted", [
  hostedAgentSchema.extend({ accepted: z.literal(true) }),
  z.object({ accepted: z.literal(false), reason: z.enum(["incomplete", "refused"]) }),
]);
export type RunnerCodeAnswer = z.infer<typeof runnerCodeAnswerSchema>;

/** One turn: what the person asked, and the link its agent reaches the board by, for this turn. */
export const runnerTurnSchema = hostedRunInputSchema.extend({
  connector: z.url({ protocol: /^https?$/ }),
  secret: z.string().regex(/^cb_[A-Za-z0-9_-]{43}$/),
});
export type RunnerTurn = z.infer<typeof runnerTurnSchema>;

const PROVIDER_HOSTS: ReadonlySet<string> = new Set([
  "claude.ai",
  "claude.com",
  "platform.claude.com",
  "console.anthropic.com",
]);

/** The provider's own sign-in page named in a program's words, or nothing: no other is ever shown. */
export function providerAddressOf(text: string): string | null {
  for (const [found] of text.matchAll(/https:\/\/[^\s"'<>]+/g)) {
    const url = URL.parse(found);
    if (!url || url.username || url.password || url.port || url.hash) continue;
    if (PROVIDER_HOSTS.has(url.hostname) && /^\/(?:[a-z]+\/)?oauth\/authorize$/.test(url.pathname))
      return url.href;
  }
  return null;
}
