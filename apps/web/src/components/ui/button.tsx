import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { Pending } from "@/components/ui/pending";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center rounded-control bg-clip-padding type-body-strong whitespace-nowrap transition-[color,background-color,scale] outline-none select-none focus-visible:focus-ring focus-visible:ring-ring aria-disabled:not-aria-busy:cursor-not-allowed aria-disabled:not-aria-busy:opacity-50 aria-busy:cursor-progress aria-invalid:focus-ring aria-invalid:ring-destructive-ring [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        outline:
          "bg-secondary text-secondary-foreground hover:bg-secondary-hover aria-expanded:bg-secondary-hover",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary-hover aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        destructive:
          "bg-destructive-tint text-destructive-text hover:bg-destructive-tint-hover focus-visible:ring-destructive-text",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-(--size-input) gap-2 px-3 in-data-[slot=button-group]:rounded-control has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "touch-target h-6 gap-1 rounded-item px-2 type-caption in-data-[slot=button-group]:rounded-control has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 [&_svg:not([class*='size-'])]:size-3",
        sm: "touch-target h-8 gap-1 rounded-item px-3 in-data-[slot=button-group]:rounded-control has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        lg: "h-12 gap-2 px-6 has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        icon: "size-(--size-input)",
        "icon-xs":
          "touch-target size-6 rounded-item in-data-[slot=button-group]:rounded-control [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "touch-target size-8 rounded-item in-data-[slot=button-group]:rounded-control",
        "icon-lg": "size-12",
      },
    },
    // No press scale on a link-styled button, as an `<a>` has none, nor on a menu trigger.
    compoundVariants: [
      {
        variant: ["default", "outline", "secondary", "ghost", "destructive"],
        className: "active:not-aria-[haspopup]:not-aria-disabled:scale-press",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

/**
 * Base UI's button, which never sets the browser's `disabled`:
 * `focusableWhenDisabled` keeps an unavailable or busy button in the tab
 * order, says so with `aria-disabled`, and ignores its click and its keys,
 * as a pressed "Show more", "Save" or "Next" must not throw the focus to
 * `<body>`. It is `type="button"` unless told `submit`.
 *
 * `pending` is the busy state, a request in flight, a countdown: it adds
 * `aria-busy` and, past `SPINNER_DELAY_MS`, a `Spinner` before the label,
 * which stays at full strength: busy does not look like unavailable. On an
 * icon size the spinner takes the icon's place. `disabled` is an action
 * unavailable for another reason, the only one dimmed. No `"use client"`:
 * a server page calls `buttonVariants()` for a link drawn as a button; the
 * spinner's clock is `Pending`'s, a client component. A busy
 * flag is never passed as `disabled`. A link drawn as a button is a
 * `Link` with `buttonVariants()`, never this.
 */
function Button({
  className,
  variant = "default",
  size = "default",
  disabled = false,
  pending = false,
  children,
  ...props
}: Omit<ButtonPrimitive.Props, "render" | "nativeButton" | "focusableWhenDisabled"> &
  VariantProps<typeof buttonVariants> & {
    /** Busy: unavailable until what it started has finished, announced as busy. */
    pending?: boolean;
  }) {
  const icon = size?.startsWith("icon") ?? false;

  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      disabled={disabled || pending}
      focusableWhenDisabled={disabled || pending}
      aria-busy={pending || undefined}
      {...props}
    >
      <Pending busy={pending} icon={icon}>
        {children as React.ReactNode}
      </Pending>
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };
