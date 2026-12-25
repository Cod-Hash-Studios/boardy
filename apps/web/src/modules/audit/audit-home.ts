import { type AUDIT_LISTS, AUDIT_OWNER, type AuditAction } from "@app/types";
import type { ModuleDomain } from "@/i18n/domains";
import type { AppMessages } from "@/i18n/messages";

/**
 * The namespace that holds an action's audit words: `<owner>.audit`, from `AUDIT_OWNER`.
 * Under it, a sentence sits at `action.<action>` and a list label at `field.<subject>.<value>`.
 */
export type AuditHome<A extends AuditAction> = A extends AuditAction
  ? (typeof AUDIT_OWNER)[A] extends infer O extends ModuleDomain
    ? `${O}.audit`
    : never
  : never;

/** One member per action, never a cross product. */
export type AuditSentence<A extends AuditAction = AuditAction> = A extends AuditAction
  ? `${AuditHome<A>}.action.${A}`
  : never;

type AuditMessagesOf<O> = O extends ModuleDomain
  ? AppMessages[O] extends { audit: infer M }
    ? M
    : never
  : never;

/** Whether the dotted path `P` names a message of `T`, as next-intl reads a dot as nesting. */
type Holds<T, P extends string> = [T] extends [never]
  ? false
  : P extends `${infer H}.${infer R}`
    ? H extends keyof T
      ? Holds<T[H], R>
      : false
    : P extends keyof T
      ? true
      : false;

/** The sentence or list labels of action `A` that its owner's namespace lacks. */
type MissingOf<A extends AuditAction> = (typeof AUDIT_OWNER)[A] extends infer O
  ?
      | (Holds<AuditMessagesOf<O>, `action.${A}`> extends true ? never : `action.${A}`)
      | (A extends keyof typeof AUDIT_LISTS
          ? {
              [K in keyof (typeof AUDIT_LISTS)[A]]: (typeof AUDIT_LISTS)[A][K] extends readonly (infer V extends
                string)[]
                ? A extends `${infer S}.${string}`
                  ? V extends string
                    ? Holds<AuditMessagesOf<O>, `field.${S}.${V}`> extends true
                      ? never
                      : `field.${S}.${V}`
                    : never
                  : never
                : never;
            }[keyof (typeof AUDIT_LISTS)[A]]
          : never)
  : never;

/**
 * Missing audit words in the default locale fail the typecheck, as does an owner with no message domain.
 * `apps/web/tests/audit-messages.test.ts` checks every other locale.
 */
type MissingWords =
  | {
      [A in AuditAction]: MissingOf<A> extends never ? never : `${A}: ${MissingOf<A>}`;
    }[AuditAction]
  | Exclude<(typeof AUDIT_OWNER)[AuditAction], ModuleDomain>;
const everyActionHasItsWords: [MissingWords] extends [never] ? true : MissingWords = true;
void everyActionHasItsWords;

/** An action this build does not know, from a newer API, falls back to `audit`, and `onError` reports it. */
export function auditHomeOf<A extends AuditAction>(action: A): AuditHome<A> {
  const owner = (AUDIT_OWNER as Record<string, string>)[action];
  return (owner === undefined ? "audit" : `${owner}.audit`) as AuditHome<A>;
}

export function auditSentenceOf<A extends AuditAction>(action: A): AuditSentence<A> {
  return `${auditHomeOf(action)}.action.${action}` as AuditSentence<A>;
}
