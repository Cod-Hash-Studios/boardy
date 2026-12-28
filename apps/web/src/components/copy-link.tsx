"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { LiveRegion } from "@/components/live-region";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** How long the button says the link is copied before it offers the copy again. */
const COPIED_MS = 2000;

/** Copies words as they are, a path of the app's made whole: `false` when the browser refuses it the clipboard. */
export async function copyAddress(address: string): Promise<boolean> {
  const isPath = address.startsWith("/");
  try {
    await navigator.clipboard.writeText(
      isPath ? new URL(address, window.location.origin).href : address,
    );
    return true;
  } catch {
    return false;
  }
}

/** What a copied link says, in its caller's namespace. */
export interface CopyLinkLabels {
  copy: string;
  copied: string;
  /** What a screen reader is told once it is copied. */
  announced: string;
  /** Said when the browser refuses the clipboard. */
  refused: string;
}

/**
 * Copies an address, the page's own unless one is given, and says so itself: its icon turns into a
 * check and its label into "Link copied" for a moment, both drawn over the resting ones so the button
 * keeps its width. Its words are its caller's, each in its own namespace.
 */
export function CopyLink({
  value,
  labels,
  size = "default",
}: {
  /** What is copied, a path of the app's made whole; the page's own address when absent. */
  value?: string;
  labels: CopyLinkLabels;
  /** Its icon alone, its label said as it is held: a `control` of the player's, or in a list's `row`. */
  size?: "default" | "control" | "row";
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const back = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(back);
  }, [copied]);
  const swap =
    "col-start-1 row-start-1 transition-[opacity,scale,filter] duration-(--duration-fast) ease-out";
  const shown = "blur-none scale-100 opacity-100";
  const away = "scale-50 opacity-0 blur-xs";
  const compact = size !== "default";
  const drawn = size === "control" ? "size-5" : "size-4";
  const button = (
    <Button
      variant={compact ? "ghost" : "secondary"}
      size={size === "row" ? "icon-sm" : "default"}
      aria-label={labels.copy}
      className={cn("group/copy", size === "control" && "size-11 px-0")}
      onClick={async () => {
        // A browser may refuse the clipboard (a frame, a permission): said, never passed over.
        if (await copyAddress(value ?? window.location.href)) setCopied(true);
        else toast.warning(labels.refused);
      }}
    >
      <span aria-hidden className="grid place-items-center">
        <Copy
          className={cn(
            swap,
            drawn,
            "group-hover/copy:-rotate-6 group-hover/copy:scale-110",
            copied ? away : shown,
          )}
        />
        <Check className={cn(swap, drawn, "text-success-text", copied ? shown : away)} />
      </span>
      {compact ? null : (
        <span aria-hidden className="grid">
          <span className={cn(swap, copied ? "opacity-0" : "opacity-100")}>{labels.copy}</span>
          <span className={cn(swap, copied ? "opacity-100" : "opacity-0")}>{labels.copied}</span>
        </span>
      )}
    </Button>
  );
  return (
    <>
      {compact ? <Hint label={copied ? labels.copied : labels.copy}>{button}</Hint> : button}
      <LiveRegion className="sr-only">{copied ? labels.announced : null}</LiveRegion>
    </>
  );
}
