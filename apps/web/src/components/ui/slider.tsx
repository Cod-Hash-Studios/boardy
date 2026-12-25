"use client";

import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { cn } from "@/lib/utils";

/** Base UI's slider, of one value: the registry's, its thumb hit through `touch-target`. */
function Slider({
  className,
  label,
  ...props
}: Omit<SliderPrimitive.Root.Props<number>, "aria-label" | "children"> & { label: string }) {
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      thumbAlignment="edge"
      className={cn("w-full", className)}
      {...props}
    >
      <SliderPrimitive.Control className="relative flex h-(--size-input-sm) w-full touch-none select-none items-center">
        <SliderPrimitive.Track className="relative h-1 w-full grow rounded-full bg-input">
          <SliderPrimitive.Indicator className="h-full rounded-full bg-primary" />
          <SliderPrimitive.Thumb
            aria-label={label}
            className="block size-4 rounded-full bg-primary outline-none touch-target has-[:focus-visible]:focus-ring has-[:focus-visible]:ring-ring"
          />
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

export { Slider };
