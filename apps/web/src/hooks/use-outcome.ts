"use client";

import { refusedPaths } from "@app/data/api-client";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import type { FieldPath, FieldValues, UseFormReturn } from "react-hook-form";
import { formOnScreen, saidByRevisionConflict } from "@/components/form-outcome";
import { usePageBanner } from "@/components/page-banner";
import { type ToastAction, toast, toastLeftFailure } from "@/components/ui/toast";
import { type ErrorsNamespace, useErrorMessage } from "@/hooks/use-error-message";
import {
  AuthCallError,
  type AuthErrorKey,
  ERROR_SUBJECT,
  type ErrorSubject,
} from "@/lib/auth/errors";
import { sayFull } from "@/stores/full-organization";

/**
 * An API issue's body path, joined by dots (`copy.fr.title`),
 * or a Better Auth refusal's subject (`ERROR_SUBJECT`).
 */
export type RefusalSubject = ErrorSubject | (string & {});

/** Maps each refusal subject to its field, listed in the form's order. */
export type RefusedFields<TValues extends FieldValues> = Partial<
  Record<RefusalSubject, FieldPath<TValues>>
>;

export type SayOptions<TValues extends FieldValues, T = unknown> = {
  /** Shown in a success toast. */
  done?: string;
  /** What that toast offers on what was made, such as opening it. */
  offer?: (value: T) => ToastAction;
  form?: UseFormReturn<TValues>;
  fields?: RefusedFields<TValues>;
  /** Empties a refused field first, for a value retyped whole such as a sign-in code. */
  clear?: boolean;
  /** The organization written in, when it is not the one shown: what a full one's window is about. */
  into?: string;
  /** Returns true when the screen handled the refusal itself, so nothing else shows it. */
  handled?: (error: unknown) => boolean;
};

/**
 * Shows a write's outcome on screen.
 * It is awaited rather than passed to `mutate()`, so it outlives a row its own button removed.
 * A success answers `{ value }`. A failure answers `null` and is shown in the first place that applies:
 *
 * 1. a lasting toast, if `form` has left the screen (a success then answers `null` too);
 * 2. `handled`;
 * 3. the row form's `RevisionConflict`, for a 412;
 * 4. the `fields` it is about, the first focused (API issues read `common.validation.invalid`, as the API speaks English);
 * 5. the top of `form`;
 * 6. the page banner.
 *
 * A full organization opens its window besides, which says whom to call for more room (`sayFull`).
 *
 *   const say = useOutcome("<module>.errors");
 *   const saved = await say(update.mutateAsync(input), { done: t("saved"), form, fields });
 */
export function useOutcome(namespace?: ErrorsNamespace) {
  const errorMessage = useErrorMessage(namespace);
  const authErrors = useTranslations("auth.errors");
  const validation = useTranslations("common.validation");
  const banner = usePageBanner();
  return useCallback(
    async <T, TValues extends FieldValues = FieldValues>(
      act: Promise<T>,
      { done, offer, form, fields, clear = false, into, handled }: SayOptions<TValues, T> = {},
    ): Promise<{ value: T } | null> => {
      if (!form) banner(null);
      const left = () => form !== undefined && !formOnScreen(form);
      const failed = (error: unknown) =>
        error instanceof AuthCallError ? authErrors(error.key) : errorMessage(error);
      try {
        const value = await act;
        if (done) toast.success(done, { action: offer?.(value) });
        return left() ? null : { value };
      } catch (error) {
        sayFull(error, into);
        if (left()) toastLeftFailure(failed(error));
        else if (handled?.(error) || (form && saidByRevisionConflict(form, error))) {
          // Said by the screen's way out, or by `RevisionConflict`.
        } else if (!form) banner(failed(error));
        else if (
          !onFields(form, fields, subjectsOf(error, validation("invalid"), authErrors), clear)
        )
          form.setError("root", { message: failed(error) });
        return null;
      }
    },
    [errorMessage, authErrors, validation, banner],
  );
}

function subjectsOf(
  error: unknown,
  invalid: string,
  authErrors: (key: AuthErrorKey) => string,
): Map<string, string> {
  if (error instanceof AuthCallError) {
    const subject = ERROR_SUBJECT[error.key];
    return new Map(subject ? [[subject, authErrors(error.key)]] : []);
  }
  return new Map(refusedPaths(error).map((path) => [path, invalid]));
}

// Returns false when no field matched, so the caller shows the refusal at the form's top.
function onFields<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  fields: RefusedFields<TValues> = {},
  subjects: Map<string, string>,
  clear: boolean,
): boolean {
  const refused = new Map<FieldPath<TValues>, string>();
  for (const [subject, field] of Object.entries(fields) as [string, FieldPath<TValues>][]) {
    const message = subjects.get(subject);
    if (message !== undefined && !refused.has(field)) refused.set(field, message);
  }
  [...refused].forEach(([field, message], index) => {
    if (clear) form.resetField(field, { keepError: false });
    form.setError(field, { message }, { shouldFocus: index === 0 });
  });
  return refused.size > 0;
}
