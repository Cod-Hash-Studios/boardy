"use client";

import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import type * as React from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A task or a choice over the page on a phone: a sheet from the bottom edge,
 * Base UI's drawer. It rises by its height on `--duration-base` and the
 * entrance curve; a finger drags it down by its handle or its header, the
 * sheet following it with no lag, and a release past its threshold or a
 * flick sends it away from where it is, a short one brings it back
 * (`sheet-motion`, `globals.css`; the owner, 2026-11-27). The drag is never
 * the only way out: the scrim, Escape and its own Cancel or close close it,
 * and the focus is held and given back as a dialog's. The sheet keeps clear
 * of the home indicator and of the software keyboard.
 */
function BottomSheet({
  children,
  ...props
}: Omit<DrawerPrimitive.Root.Props, "swipeDirection" | "children"> & {
  children?: React.ReactNode;
}) {
  return (
    <DrawerPrimitive.Root data-slot="bottom-sheet" swipeDirection="down" {...props}>
      <DrawerPrimitive.VirtualKeyboardProvider>{children}</DrawerPrimitive.VirtualKeyboardProvider>
    </DrawerPrimitive.Root>
  );
}

function BottomSheetTrigger({ ...props }: DrawerPrimitive.Trigger.Props) {
  return <DrawerPrimitive.Trigger data-slot="bottom-sheet-trigger" {...props} />;
}

function BottomSheetClose({ ...props }: DrawerPrimitive.Close.Props) {
  return <DrawerPrimitive.Close data-slot="bottom-sheet-close" {...props} />;
}

/**
 * The sheet: the scrim, which fades with the drag, the handle (drawn, not
 * named: a screen reader closes it by Escape or its actions), and what it
 * holds, scrolling past `--size-sheet-max`.
 */
function BottomSheetContent({ className, children, ...props }: DrawerPrimitive.Popup.Props) {
  return (
    <DrawerPrimitive.Portal>
      <DrawerPrimitive.Backdrop
        data-slot="bottom-sheet-overlay"
        className="fixed inset-0 z-50 min-h-dvh modal-scrim sheet-scrim-motion supports-[-webkit-touch-callout:none]:absolute"
      />
      <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
        <DrawerPrimitive.Popup
          data-slot="bottom-sheet-content"
          className={cn(
            "flex max-h-(--size-sheet-max) w-full flex-col rounded-t-window modal-surface pb-(--spacing-safe-bottom) type-body outline-none sheet-motion",
            className,
          )}
          {...props}
        >
          <div
            data-slot="bottom-sheet-handle"
            aria-hidden="true"
            className="flex h-6 shrink-0 cursor-grab items-center justify-center active:cursor-grabbing"
          >
            <span className="h-1 w-9 rounded-full bg-muted-foreground opacity-40" />
          </div>
          <DrawerPrimitive.Content
            data-slot="bottom-sheet-body"
            className="flex min-h-0 flex-col gap-(--spacing-form) overflow-y-auto overscroll-contain px-(--spacing-form) pb-(--spacing-form)"
          >
            {children}
          </DrawerPrimitive.Content>
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  );
}

function BottomSheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="bottom-sheet-header"
      className={cn("flex flex-col gap-1", className)}
      {...props}
    />
  );
}

function BottomSheetTitle({ className, ...props }: DrawerPrimitive.Title.Props) {
  return (
    <DrawerPrimitive.Title
      data-slot="bottom-sheet-title"
      className={cn("type-heading", className)}
      {...props}
    />
  );
}

function BottomSheetDescription({ className, ...props }: DrawerPrimitive.Description.Props) {
  return (
    <DrawerPrimitive.Description
      data-slot="bottom-sheet-description"
      className={cn("type-body text-muted-foreground", className)}
      {...props}
    />
  );
}

/**
 * An action sheet's list: full-width rows a finger's height, the
 * destructive one in its colour, Cancel set apart below them.
 */
function BottomSheetActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="bottom-sheet-actions"
      className={cn("flex flex-col gap-1", className)}
      {...props}
    />
  );
}

/** One action of the sheet; it runs and the sheet closes. */
function BottomSheetAction({
  className,
  destructive = false,
  ...props
}: DrawerPrimitive.Close.Props & { destructive?: boolean }) {
  return (
    <DrawerPrimitive.Close
      data-slot="bottom-sheet-action"
      className={cn(
        buttonVariants({ variant: "ghost", size: "lg" }),
        // Its text on the title's edge, its fill under the pointer past it.
        "-mx-3 justify-start px-3",
        destructive && "text-destructive-text hover:bg-destructive-tint",
        className,
      )}
      {...props}
    />
  );
}

/** The way out without acting, below the actions. */
function BottomSheetCancel({ className, ...props }: DrawerPrimitive.Close.Props) {
  return (
    <DrawerPrimitive.Close
      data-slot="bottom-sheet-cancel"
      className={cn(buttonVariants({ variant: "secondary", size: "lg" }), "mt-2 w-full", className)}
      {...props}
    />
  );
}

export {
  BottomSheet,
  BottomSheetAction,
  BottomSheetActions,
  BottomSheetCancel,
  BottomSheetClose,
  BottomSheetContent,
  BottomSheetDescription,
  BottomSheetHeader,
  BottomSheetTitle,
  BottomSheetTrigger,
};
