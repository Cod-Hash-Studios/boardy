"use client";

import type * as React from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/** The sidebar's width on a phone, where it is a sheet over the page. */
const SIDEBAR_WIDTH_MOBILE = "18rem";

/**
 * The app shell's sidebar on a phone: a sheet from its edge, named by the
 * navigation's label. In a module of its own, which `Sidebar` loads on a
 * phone alone, so a computer never loads Base UI's dialog for it.
 */
export function SidebarSheet({
  open,
  onOpenChange,
  side,
  label,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side: "left" | "right";
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        data-sidebar="sidebar"
        data-slot="sidebar"
        data-mobile="true"
        aria-describedby={undefined}
        showCloseButton={false}
        className="w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground"
        style={{ "--sidebar-width": SIDEBAR_WIDTH_MOBILE } as React.CSSProperties}
        side={side}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{label}</SheetTitle>
        </SheetHeader>
        <div className="flex h-full w-full flex-col">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
