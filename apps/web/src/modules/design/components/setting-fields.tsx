"use client";

import { type ReactNode, useId } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** A setting of a component, in a panel: its name in one column, what sets it in the other. */
export function Labelled({
  label,
  children,
}: {
  label: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="w-20 shrink-0 type-label text-muted-foreground wrap-anywhere">
        {label}
      </label>
      <div className="min-w-0 flex-1">{children(id)}</div>
    </div>
  );
}

export function Choice({
  label,
  value,
  values,
  none,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  values: readonly string[];
  /** What the absence of a value is called, `null` when one is always given. */
  none: string | null;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Labelled label={label}>
      {(id) => (
        <Select<string>
          value={value}
          readOnly={disabled}
          onValueChange={(next) => onChange(next ?? "")}
        >
          <SelectTrigger id={id} size="sm" className="w-full">
            <SelectValue>{value || none}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {none !== null && <SelectItem value="">{none}</SelectItem>}
            {values.map((one) => (
              <SelectItem key={one} value={one}>
                {one}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Labelled>
  );
}
