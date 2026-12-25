"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { cn } from "@/lib/utils";

/**
 * Base UI's radio group. A group is never unavailable as a whole: its
 * options are, one by one (`RadioGroupItem`), each staying focusable, so a
 * focused option that turns unavailable keeps the focus. Tab enters on the
 * chosen option, the arrows move and choose.
 */
function RadioGroup<Value extends string>({
  className,
  onValueChange,
  value,
  ...props
}: Omit<RadioGroupPrimitive.Props<Value>, "disabled" | "onValueChange" | "value"> & {
  onValueChange?: (value: Value) => void;
  /** The option chosen; `null` while none is, the group still controlled. */
  value?: Value | null;
}) {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      className={cn("grid w-full gap-3", className)}
      onValueChange={(next) => onValueChange?.(next as Value)}
      value={value as Value | undefined}
      {...props}
      disabled={false}
    />
  );
}

/**
 * An option, unavailable as `Button` is: `readOnly` and `aria-disabled`,
 * never the browser's `disabled`. Hit through `touch-target`, focus ring at
 * full strength, its dot entering with a zoom.
 */
function RadioGroupItem({
  className,
  disabled = false,
  ...props
}: Omit<RadioPrimitive.Root.Props, "disabled" | "readOnly"> & { disabled?: boolean }) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      readOnly={disabled}
      aria-disabled={disabled || undefined}
      className={cn(
        "group/radio-group-item peer relative flex aspect-square size-4 shrink-0 items-center justify-center rounded-full control-edge border-input bg-input-fill outline-none group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input touch-target focus-visible:border-ring focus-visible:focus-ring focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:focus-ring aria-invalid:ring-destructive-ring aria-invalid:aria-checked:border-primary dark:aria-invalid:border-destructive-text data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground group-has-[:focus-visible]/field-label:data-checked:border-primary dark:data-checked:bg-primary",
        className,
      )}
      {...props}
    >
      <RadioPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="size-2 rounded-full bg-primary-foreground duration-(--duration-fast) ease-out animate-in fade-in-0 zoom-in-75"
      />
    </RadioPrimitive.Root>
  );
}

export { RadioGroup, RadioGroupItem };
