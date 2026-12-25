import { ApiRequestError, UNANSWERED_CODES } from "@app/data/api-client";
import { ERROR_CODES, ERROR_OWNER, type ErrorCode, type RefusalCode, STATUS_OF } from "@app/types";
import type { ModuleDomain } from "@/i18n/domains";
import type { AppMessages } from "@/i18n/messages";

/**
 * One map from an API error to its sentence key. Platform codes live in `common.errors`, a module's in `<m>.errors`.
 * The web never renders an error's `detail`. Better Auth's codes map through `lib/auth/errors.ts`.
 */

/** Every refusal (status below 500), `unavailable` for no answer, `generic` for anything else. */
export type CommonErrorKey = RefusalCode | "unavailable" | "generic";

type OwnedBy<O> = {
  [C in RefusalCode]: (typeof ERROR_OWNER)[C] extends O ? C : never;
}[RefusalCode];

type ErrorsOf<M extends ModuleDomain> = AppMessages[M] extends { errors: infer E }
  ? keyof E
  : never;

// A sentence missing from its owner's namespace fails the typecheck, as does an owner with no message domain.
// `apps/web/tests/error-messages.test.ts` checks every locale.
type MissingSentence =
  | Exclude<OwnedBy<"platform"> | "unavailable" | "generic", keyof AppMessages["common"]["errors"]>
  | { [M in ModuleDomain]: Exclude<OwnedBy<M>, ErrorsOf<M>> }[ModuleDomain]
  | Exclude<(typeof ERROR_OWNER)[ErrorCode], "platform" | ModuleDomain>;
const everyKeyHasASentence: [MissingSentence] extends [never] ? true : MissingSentence = true;
void everyKeyHasASentence;

export type ErrorHome<K extends CommonErrorKey> = K extends ErrorCode
  ? (typeof ERROR_OWNER)[K] extends infer O extends ModuleDomain
    ? `${O}.errors`
    : "common.errors"
  : "common.errors";

/** One member per key, such as `items.errors.ITEM_NOT_FOUND`, never a cross product. */
export type ErrorSentence<K extends CommonErrorKey = CommonErrorKey> = K extends CommonErrorKey
  ? `${ErrorHome<K>}.${K}`
  : never;

export function errorHomeOf<K extends CommonErrorKey>(key: K): ErrorHome<K> {
  const owner = (ERROR_OWNER as Record<string, string>)[key];
  return (
    owner === undefined || owner === "platform" ? "common.errors" : `${owner}.errors`
  ) as ErrorHome<K>;
}

export function errorSentenceOf<K extends CommonErrorKey>(key: K): ErrorSentence<K> {
  return `${errorHomeOf(key)}.${key}` as ErrorSentence<K>;
}

const SAID: ReadonlySet<string> = new Set<string>(
  ERROR_CODES.filter((code) => {
    const status = STATUS_OF[code];
    return status !== null && status < 500;
  }),
);

export function errorKeyOf(error: unknown): CommonErrorKey {
  const code = error instanceof ApiRequestError ? error.code : undefined;
  if (code && UNANSWERED_CODES.has(code)) return "unavailable";
  if (code && SAID.has(code)) return code as CommonErrorKey;
  return "generic";
}
