"use client";

import * as React from "react";
import { CODE_SLOT } from "@/components/ui/field-surface";
import { cn } from "@/lib/utils";

type CodeSlotsProps = Omit<
  React.ComponentProps<"input">,
  "value" | "onChange" | "maxLength" | "type" | "inputMode" | "autoComplete"
> & {
  /** How many digits make the code whole. */
  length: number;
  value: string;
  /** The digits alone, cut to `length`, with the form the field is in. */
  onChange: (code: string, form: HTMLFormElement | null) => void;
};

/**
 * A code typed into one slot per digit, drawn over one real field, so the
 * label, the description, the error, the browser's one-time-code autofill
 * and a paste all reach a single input. The registry's `input-otp` writes a
 * `<style>` element of its own, which the nonce-based CSP refuses. The field
 * keeps the digits alone, cut to the length — never a `maxLength`, which
 * would cut a pasted "482 913" before its space is dropped.
 */
function CodeSlots({
  length,
  value,
  onChange,
  className,
  onFocus,
  onBlur,
  ref,
  ...props
}: CodeSlotsProps) {
  const [focused, setFocused] = React.useState(false);
  const input = React.useRef<HTMLInputElement | null>(null);
  const next = Math.min(value.length, length - 1);
  const invalid = props["aria-invalid"] === true || props["aria-invalid"] === "true";

  // The caret always stands after the last digit, where the next one goes.
  const toEnd = () => {
    const field = input.current;
    if (field) field.setSelectionRange(field.value.length, field.value.length);
  };

  return (
    <div data-slot="code-slots" className={cn("relative flex w-full gap-2", className)}>
      <input
        {...props}
        ref={(node) => {
          input.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        spellCheck={false}
        value={value}
        onChange={(event) => {
          const code = event.currentTarget.value.replace(/\D/g, "").slice(0, length);
          onChange(code, event.currentTarget.form);
        }}
        onFocus={(event) => {
          setFocused(true);
          toEnd();
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        onSelect={toEnd}
        className="absolute inset-0 z-10 size-full cursor-text bg-transparent text-base text-transparent md:text-sm caret-transparent outline-none selection:bg-transparent"
      />
      {Array.from({ length }, (_, index) => {
        const active = focused && index === next;
        return (
          <span
            // The slots stand for the field's one value, read by its label.
            aria-hidden
            // biome-ignore lint/suspicious/noArrayIndexKey: a slot is its place in the code.
            key={index}
            data-active={active || undefined}
            data-invalid={invalid || undefined}
            data-filled={index < value.length || undefined}
            className={cn(
              CODE_SLOT,
              "flex h-(--size-otp) min-w-0 flex-1 items-center justify-center type-title text-foreground",
            )}
          >
            {value[index]}
          </span>
        );
      })}
    </div>
  );
}

export { CodeSlots };
