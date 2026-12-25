import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { Slot } from "@/components/ui/slot";
import { STATUS_TINT } from "@/components/ui/status";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full px-2 type-caption font-medium whitespace-nowrap transition-[color,background-color] focus-visible:focus-ring focus-visible:ring-ring has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-invalid:focus-ring aria-invalid:ring-destructive-ring [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary-hover",
        // Its own fill, two steps off a card (`--badge`): one step read as no fill.
        secondary: "bg-badge text-secondary-foreground [a]:hover:bg-badge-hover",
        ...STATUS_TINT,
        outline: "bg-badge text-secondary-foreground [a]:hover:bg-badge-hover",
        ghost: "hover:bg-muted hover:text-muted-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
