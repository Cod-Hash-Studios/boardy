"use client";

import { type RefObject, useId } from "react";
import { BottomSheet, BottomSheetContent, BottomSheetTitle } from "@/components/ui/bottom-sheet";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

/**
 * A column's filter on a phone: its values as a radio group in a bottom
 * sheet, a row of 44px each; a choice applies and closes the sheet, the
 * focus back on the filter's button.
 */
export function FilterSheet({
  open,
  onOpenChange,
  anchor,
  title,
  options,
  value,
  onChoose,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: RefObject<HTMLButtonElement | null>;
  title: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChoose: (value: string) => void;
}) {
  const id = useId();
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange}>
      <BottomSheetContent finalFocus={anchor}>
        <BottomSheetTitle id={`${id}-title`}>{title}</BottomSheetTitle>
        <RadioGroup
          aria-labelledby={`${id}-title`}
          value={value}
          onValueChange={onChoose}
          className="gap-0"
        >
          {options.map((option) => (
            <Label
              key={option.value}
              htmlFor={`${id}-${option.value}`}
              className="flex min-h-11 items-center gap-(--spacing-stack) type-body"
            >
              <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
              {option.label}
            </Label>
          ))}
        </RadioGroup>
      </BottomSheetContent>
    </BottomSheet>
  );
}
