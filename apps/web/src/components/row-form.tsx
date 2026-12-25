"use client";

import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { DefaultValues, FieldValues, Resolver, UseFormReturn } from "react-hook-form";
import { formStateNow, useAppForm } from "@/components/form";
import { conflicts } from "@/components/form-outcome";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/**
 * A form that edits one cached row and follows it.
 * Clean, a newer row becomes its values. Dirty, typed values stay, and a row with a revision
 * shows a conflict instead.
 */
type RowFormOptions<TRow, TValues extends FieldValues> = {
  row: TRow;
  values: (row: TRow) => TValues;
  resolver: Resolver<TValues>;
};

export function useRowForm<TRow, TValues extends FieldValues>(
  options: RowFormOptions<TRow, TValues> & {
    /** For a row the API guards by `If-Match`. */
    revisionOf: (row: TRow) => number;
  },
): RowForm<TRow, TValues, number>;
export function useRowForm<TRow, TValues extends FieldValues>(
  options: RowFormOptions<TRow, TValues> & { revisionOf?: undefined },
): RowForm<TRow, TValues, undefined>;
export function useRowForm<TRow, TValues extends FieldValues>({
  row,
  values,
  revisionOf,
  resolver,
}: RowFormOptions<TRow, TValues> & {
  revisionOf?: (row: TRow) => number;
}): RowForm<TRow, TValues, number | undefined> {
  const form = useAppForm<TValues>({
    resolver,
    defaultValues: values(row) as DefaultValues<TValues>,
  });
  const [base, setBase] = useState(() => revisionOf?.(row));
  // Set on a 412, before the refetched row may have arrived.
  const [refused, setRefused] = useState(false);

  // A row is compared by revision, or else by its values. A row rebuilt each render with equal
  // values must count as the same, or the reset would loop.
  const versionOf = (row: TRow) => revisionOf?.(row) ?? JSON.stringify(values(row));
  const [first] = useState(() => versionOf(row));
  const seen = useRef(first);
  const follow = useEffectEvent((row: TRow, submitting: boolean) => {
    const version = versionOf(row);
    if (version === seen.current) return;
    const now = formStateNow(form);
    // During a submit, the refetched row lands before `saved()`. It is the save, not a conflict.
    // Leave it unseen so a failed submit handles it afterwards.
    if (submitting || now.isSubmitting) return;
    seen.current = version;
    if (!now.isDirty) {
      form.reset(values(row));
      setBase(revisionOf?.(row));
      setRefused(false);
    } else if (revisionOf === undefined) {
      form.reset(values(row), { keepDirtyValues: true });
    }
  });
  // A dependency too, so a row that arrived during a failed submit is handled once it ends.
  const submitting = form.formState.isSubmitting;
  useEffect(() => follow(row, submitting), [row, submitting]);

  const guarded = revisionOf !== undefined;
  useEffect(() => {
    if (!guarded) return;
    conflicts.set(form, () => setRefused(true));
    return () => void conflicts.delete(form);
  }, [form, guarded]);

  const latest = revisionOf?.(row);
  const { isDirty, isSubmitting } = form.formState;
  const conflict =
    revisionOf !== undefined && !isSubmitting && (refused || (isDirty && latest !== base));

  return {
    form,
    revision: base,
    conflict,
    saved: (answered: TRow) => {
      seen.current = versionOf(answered);
      form.reset(values(answered));
      setBase(revisionOf?.(answered));
      setRefused(false);
    },
    takeLatest: () => {
      form.reset(values(row));
      setBase(latest);
      setRefused(false);
    },
    keepMine: () => {
      form.reset(values(row), { keepDirtyValues: true });
      setBase(latest);
      setRefused(false);
    },
  };
}

export type RowForm<TRow, TValues extends FieldValues, TRevision = number | undefined> = {
  form: UseFormReturn<TValues>;
  /** The revision the values were made on, sent as `If-Match`. Never the cache's latest. */
  revision: TRevision;
  /** The row moved on since the values were made, or a save got a 412. */
  conflict: boolean;
  /** The saved row becomes the clean values and the base revision. */
  saved: (row: TRow) => void;
  takeLatest: () => void;
  /** Rebases what was typed on the latest revision, so the next save replaces it. */
  keepMine: () => void;
};

/** Shown at the top of a row form whose row changed meanwhile: load the latest, or keep mine. */
export function RevisionConflict<TRow, TValues extends FieldValues>({
  rowForm,
}: {
  rowForm: RowForm<TRow, TValues, number>;
}) {
  const t = useTranslations("common.conflict");
  if (!rowForm.conflict) return null;
  return (
    <Alert variant="warning">
      <AlertTitle>{t("title")}</AlertTitle>
      <AlertDescription>
        <p>{t("description")}</p>
        <div className="mt-(--spacing-field) flex flex-wrap gap-(--spacing-field)">
          <Button type="button" size="sm" variant="outline" onClick={rowForm.takeLatest}>
            {t("takeLatest")}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={rowForm.keepMine}>
            {t("keepMine")}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
