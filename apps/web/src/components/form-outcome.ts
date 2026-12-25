import { ApiRequestError } from "@app/data/api-client";
import type { FieldValues, UseFormReturn } from "react-hook-form";

/*
 * What a write's outcome asks of a form (`hooks/use-outcome.ts`), apart from the forms themselves: a
 * page that writes with no form of its own then loads none of react-hook-form.
 */

/** The forms on screen, each kept here by its `Form` while it is mounted. */
// biome-ignore lint/suspicious/noExplicitAny: any form's values.
export const onScreen = new WeakSet<UseFormReturn<any>>();

/**
 * A write that answers after its form left still shows its outcome, but runs no `onSaved` that would
 * pull the person back.
 */
export function formOnScreen<TValues extends FieldValues>(form: UseFormReturn<TValues>): boolean {
  return onScreen.has(form);
}

/** Each revision-guarded row form's 412 handler, keyed by its form, so `say(…, { form })` finds it unwired. */
// biome-ignore lint/suspicious/noExplicitAny: any form's values.
export const conflicts = new WeakMap<UseFormReturn<any>, () => void>();

/** True when `error` is a 412 `REVISION_CHANGED` on a guarded row form, which its `RevisionConflict` then shows. */
export function saidByRevisionConflict<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  error: unknown,
): boolean {
  const refused = conflicts.get(form);
  if (!refused || !(error instanceof ApiRequestError) || error.code !== "REVISION_CHANGED")
    return false;
  refused();
  return true;
}
