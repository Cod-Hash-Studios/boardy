import type * as React from "react";
import { FIELD_SURFACE } from "@/components/ui/field-surface";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        FIELD_SURFACE,
        "h-(--size-input) w-full min-w-0 px-3 text-base file:inline-flex file:h-full file:border-0 file:bg-transparent file:type-body file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
