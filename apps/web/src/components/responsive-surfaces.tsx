"use client";

import type { ReactNode } from "react";
import {
  BottomSheet,
  BottomSheetContent,
  BottomSheetDescription,
  BottomSheetHeader,
  BottomSheetTitle,
} from "@/components/ui/bottom-sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** What `ResponsiveDialog` hands the surface it draws, a computer's or a phone's. */
export interface SurfaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  finalFocus: () => HTMLElement | true;
  /** The computer's window a size wider (`ResponsiveDialog`'s `wide`). */
  wide?: boolean;
  children: ReactNode;
}

/**
 * `ResponsiveDialog`'s two surfaces, in a module of their own that it loads
 * as it first opens (`next/dynamic`): a page that opens none never loads
 * Base UI's dialog or drawer.
 */
export function ComputerDialog({
  open,
  onOpenChange,
  title,
  description,
  finalFocus,
  wide = false,
  children,
}: SurfaceProps) {
  const describedBy = description ? {} : { "aria-describedby": undefined };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        {...describedBy}
        finalFocus={finalFocus}
        className={wide ? "max-w-xl" : undefined}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** The phone's: a sheet from the bottom, which a finger drags down. */
export function PhoneSheet({
  open,
  onOpenChange,
  title,
  description,
  finalFocus,
  children,
}: SurfaceProps) {
  const describedBy = description ? {} : { "aria-describedby": undefined };
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange}>
      <BottomSheetContent {...describedBy} finalFocus={finalFocus}>
        <BottomSheetHeader>
          <BottomSheetTitle>{title}</BottomSheetTitle>
          {description && <BottomSheetDescription>{description}</BottomSheetDescription>}
        </BottomSheetHeader>
        {children}
      </BottomSheetContent>
    </BottomSheet>
  );
}
