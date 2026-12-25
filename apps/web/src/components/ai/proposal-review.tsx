"use client";

import { ApiRequestError } from "@app/data/api-client";
import type { AiProposalValue } from "@app/types";
import type { AiProposalDTO } from "@app/types/modules/ai/dto";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { ErrorsNamespace } from "@/hooks/use-error-message";
import { useOutcome } from "@/hooks/use-outcome";
import { AiGenerated, AiText, adoptAiText, editedFrom } from "./ai-text";
import { type Material, SourceSpan } from "./source-span";

export interface ReviewField {
  /** Its title, "Summary". */
  label: string;
  /** Its name inside a sentence: "Edit the summary". */
  name: string;
  /** A closed set the value is a key of, with the product's word for each. */
  options?: readonly { value: string; label: string }[];
  /** Why the value is sensitive, shown beside the check that applies it. */
  sensitive?: string;
}

export interface ReviewDecision {
  edits: Record<string, string | string[]>;
  confirmed: string[];
}

type Values = {
  editing: Record<string, boolean>;
  edited: Record<string, string>;
  confirmed: Record<string, boolean>;
};

/**
 * Reviews an AI proposal: apply, edit a value first, or reject. A sensitive value applies only
 * once checked or edited. A proposal made on another revision is stale and offers only asking again.
 * The API refuses the same cases (409 `AI_PROPOSAL_STALE`, 412), so the UI is not the only guard.
 */
export function ProposalReview({
  proposal,
  subjectRevision,
  fields,
  materials,
  unavailable,
  errors,
  accept,
  reject,
  askAgain,
}: {
  proposal: AiProposalDTO;
  /** The row's revision as shown. A proposal made on another is stale. */
  subjectRevision: number;
  fields: Readonly<Record<string, ReviewField>>;
  materials: Readonly<Record<string, Material>>;
  unavailable: string | null;
  errors: ErrorsNamespace;
  accept: (decision: ReviewDecision) => Promise<unknown>;
  reject: () => Promise<unknown>;
  askAgain: () => Promise<unknown>;
}) {
  const t = useTranslations("common.ai.review");
  const say = useOutcome(errors);
  const [refusedStale, setRefusedStale] = useState(false);
  const form = useAppForm<Values>({
    defaultValues: {
      editing: Object.fromEntries(proposal.values.map((value) => [value.field, false])),
      edited: Object.fromEntries(
        proposal.values.map((value) => [value.field, adoptAiText(value.value)]),
      ),
      confirmed: Object.fromEntries(proposal.values.map((value) => [value.field, false])),
    },
  });
  const stale = refusedStale || proposal.subjectRevision !== subjectRevision;
  const decides = unavailable === null && !stale;

  async function onSubmit(values: Values) {
    await say(accept(decisionOf(proposal.values, values)), {
      done: t("accepted"),
      // Stale as it was sent: shown here, once, with the way out.
      handled: (error) => {
        const isStale =
          error instanceof ApiRequestError &&
          (error.code === "AI_PROPOSAL_STALE" || error.code === "REVISION_CHANGED");
        if (isStale) setRefusedStale(true);
        return isStale;
      },
      form,
    });
  }

  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      <AiGenerated title={<h3 className="type-heading">{t("title")}</h3>}>
        {stale && (
          <Alert variant="warning">
            <AlertTitle>{t("stale.title")}</AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-(--spacing-field)">
              {t("stale.description")}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => say(askAgain(), { form })}
              >
                {t("askAgain")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        <ul className="flex flex-col gap-(--spacing-section)">
          {proposal.values.map((value) => (
            <ValueReview
              key={value.field}
              value={value}
              field={fields[value.field] ?? { label: value.field, name: value.field }}
              materials={materials}
              form={form}
              decides={decides}
            />
          ))}
        </ul>
      </AiGenerated>
      {unavailable !== null && <p className="type-caption text-muted-foreground">{unavailable}</p>}
      {decides && (
        <div className="flex flex-wrap gap-(--spacing-field)">
          <FormSubmit>{t("accept")}</FormSubmit>
          <Button
            type="button"
            variant="outline"
            onClick={() => say(reject(), { done: t("rejected"), form })}
          >
            {t("reject")}
          </Button>
        </div>
      )}
    </Form>
  );
}

export function decisionOf(proposed: readonly AiProposalValue[], values: Values): ReviewDecision {
  const edits: Record<string, string | string[]> = {};
  const confirmed: string[] = [];
  for (const value of proposed) {
    const typed = values.edited[value.field];
    if (values.editing[value.field] && typed !== undefined && editedFrom(value.value, typed))
      edits[value.field] = Array.isArray(value.value)
        ? typed
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
        : typed;
    // A sensitive value edited back to itself was still chosen, so it applies as proposed.
    else if (value.sensitive && (values.confirmed[value.field] || values.editing[value.field]))
      confirmed.push(value.field);
  }
  return { edits, confirmed };
}

function ValueReview({
  value,
  field,
  materials,
  form,
  decides,
}: {
  value: AiProposalValue;
  field: ReviewField;
  materials: Readonly<Record<string, Material>>;
  form: UseFormReturn<Values>;
  decides: boolean;
}) {
  const t = useTranslations("common.ai.review");
  const editing = form.watch(`editing.${value.field}`);
  const option = field.options?.find((choice) => choice.value === value.value);
  return (
    <li className="flex flex-col gap-(--spacing-field)">
      <div className="flex flex-wrap items-center gap-(--spacing-field)">
        <h4 className="type-body-strong">{field.label}</h4>
        {value.sensitive && <Badge variant="warning">{t("sensitive")}</Badge>}
      </div>
      {option ? <p className="type-body">{option.label}</p> : <AiText text={value.value} />}
      <SourceSpan span={value.source} materials={materials} />
      {decides && (
        <>
          <FormField
            control={form.control}
            name={`editing.${value.field}`}
            label={t("edit", { field: field.name })}
            orientation="horizontal"
          >
            {(control, props) => (
              <Switch
                {...props}
                checked={control.value}
                onCheckedChange={control.onChange}
                onBlur={control.onBlur}
              />
            )}
          </FormField>
          {editing && (
            <FormField
              control={form.control}
              name={`edited.${value.field}`}
              label={field.label}
              description={Array.isArray(value.value) ? t("lines") : undefined}
            >
              {(control, props) =>
                field.options ? (
                  <Select onValueChange={control.onChange} value={control.value}>
                    <SelectTrigger {...props}>
                      <SelectValue>
                        {field.options.find((choice) => choice.value === control.value)?.label}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {field.options.map((choice) => (
                        <SelectItem key={choice.value} value={choice.value}>
                          {choice.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Textarea rows={Array.isArray(value.value) ? 4 : 2} {...control} {...props} />
                )
              }
            </FormField>
          )}
          {value.sensitive && !editing && (
            <FormField
              control={form.control}
              name={`confirmed.${value.field}`}
              label={t("confirm", { field: field.name })}
              description={field.sensitive ?? t("confirmDescription")}
              orientation="horizontal"
            >
              {(control, props) => (
                <Checkbox
                  {...props}
                  checked={control.value}
                  onCheckedChange={(checked) => control.onChange(checked === true)}
                  onBlur={control.onBlur}
                />
              )}
            </FormField>
          )}
        </>
      )}
    </li>
  );
}
