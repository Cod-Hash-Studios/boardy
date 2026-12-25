"use client";

import { type ReactNode, type RefCallback, useId } from "react";
import {
  type Control,
  Controller,
  type ControllerRenderProps,
  type FieldPath,
  type FieldValues,
} from "react-hook-form";
import { useRegisterField } from "@/components/form";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { SETTING_ROW } from "./setting-row";

/**
 * What a control spreads to be labelled, described and marked invalid. `ref` is react-hook-form's,
 * so a control spreading only these props still takes the focus on a refused submit.
 */
export interface ControlProps {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby"?: string;
  ref: RefCallback<HTMLElement>;
}

/** A control of several parts, such as a period's two ends, names its group by this id. */
export const labelIdOf = (controlId: string) => `${controlId}-label`;

/**
 * A `Controller` inside shadcn's `Field`, with label, description and error wired to the control.
 * The error is no live region: it is read when the form focuses the field.
 */
export function FormField<TValues extends FieldValues, TName extends FieldPath<TValues>>({
  control,
  name,
  label,
  description,
  orientation = "vertical",
  className,
  children,
}: {
  control: Control<TValues>;
  name: TName;
  label: ReactNode;
  description?: ReactNode;
  /**
   * `horizontal` for a checkbox or a switch. A vertical field stretches them to its full width.
   * `row` is a setting's row: the label and its help on one side, the control on the other.
   */
  orientation?: "vertical" | "horizontal" | "row";
  className?: string;
  children: (field: ControllerRenderProps<TValues, TName>, props: ControlProps) => ReactNode;
}) {
  const id = useId();
  useRegisterField(name, id);
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;

  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        // Point at the error only when `FieldError` renders it. An id naming no element describes nothing.
        const describedBy =
          [description ? descriptionId : null, fieldState.error?.message ? errorId : null]
            .filter(Boolean)
            .join(" ") || undefined;
        const control = children(field, {
          id,
          ref: field.ref,
          "aria-invalid": fieldState.invalid,
          "aria-describedby": describedBy,
        });
        const fieldLabel = (
          <FieldLabel
            id={labelIdOf(id)}
            htmlFor={id}
            className={orientation === "row" ? "type-body-strong" : undefined}
          >
            {label}
          </FieldLabel>
        );
        const messages = (
          <>
            {description ? (
              <FieldDescription id={descriptionId}>{description}</FieldDescription>
            ) : null}
            <FieldError id={errorId} errors={[fieldState.error]} />
          </>
        );
        if (orientation === "row")
          return (
            <Field
              data-invalid={fieldState.invalid}
              className={cn(SETTING_ROW, "md:items-start", className)}
            >
              <FieldContent>
                {fieldLabel}
                {description ? (
                  <FieldDescription id={descriptionId}>{description}</FieldDescription>
                ) : null}
              </FieldContent>
              <div className="flex min-w-0 flex-col gap-2">
                {control}
                <FieldError id={errorId} errors={[fieldState.error]} />
              </div>
            </Field>
          );
        return (
          <Field data-invalid={fieldState.invalid} orientation={orientation} className={className}>
            {orientation === "horizontal" ? (
              <>
                {control}
                <FieldContent>
                  {fieldLabel}
                  {messages}
                </FieldContent>
              </>
            ) : (
              <>
                {fieldLabel}
                {control}
                {messages}
              </>
            )}
          </Field>
        );
      }}
    />
  );
}
